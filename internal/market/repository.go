package market

import (
	"context"
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Repository struct {
	db *pgxpool.Pool
}

func NewRepository(db *pgxpool.Pool) *Repository {
	return &Repository{db: db}
}

type Period struct {
	Key  string
	Days int
}

func ParsePeriod(value string) (Period, bool) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "", "1m":
		return Period{Key: "1m", Days: 30}, true
	case "1d":
		return Period{Key: "1d", Days: 1}, true
	case "1w":
		return Period{Key: "1w", Days: 7}, true
	case "1y":
		return Period{Key: "1y", Days: 365}, true
	case "all":
		return Period{Key: "all", Days: 0}, true
	default:
		return Period{}, false
	}
}

type OverviewFilter struct {
	Period    Period
	Condition string
	SetID     string
	Edition   string
	Limit     int
	Rank      string
}

const AllConditions = "all"

var rawConditions = []string{"Near Mint", "Lightly Played", "Moderately Played", "Heavily Played", "Damaged"}

func IsRawCondition(condition string) bool {
	return slices.Contains(rawConditions, condition)
}

type Summary struct {
	AsOf                string  `json:"asOf"`
	EvaluatedVariants   int     `json:"evaluatedVariants"`
	RisingVariants      int     `json:"risingVariants"`
	FallingVariants     int     `json:"fallingVariants"`
	UnchangedVariants   int     `json:"unchangedVariants"`
	MedianChangeAmount  float64 `json:"medianChangeAmount"`
	MedianChangePercent float64 `json:"medianChangePercent"`
}

type Mover struct {
	VariantID        string  `json:"variantId"`
	CardID           string  `json:"cardId"`
	CardName         string  `json:"cardName"`
	CardNumber       *string `json:"cardNumber"`
	SetID            string  `json:"setId"`
	SetName          string  `json:"setName"`
	SetLogoURL       *string `json:"setLogoUrl"`
	SetSymbolURL     *string `json:"setSymbolUrl"`
	ImageURL         *string `json:"imageUrl"`
	Edition          string  `json:"edition"`
	Printing         string  `json:"printing"`
	finish           string
	language         string
	Condition        string  `json:"condition"`
	StartPrice       float64 `json:"startPrice"`
	EndPrice         float64 `json:"endPrice"`
	ChangeAmount     float64 `json:"changeAmount"`
	ChangePercent    float64 `json:"changePercent"`
	StartDate        string  `json:"startDate"`
	EndDate          string  `json:"endDate"`
	ObservationCount int     `json:"observationCount"`
	Signal           string  `json:"signal"`
}

type Overview struct {
	Period    string        `json:"period"`
	Condition string        `json:"condition"`
	Rank      string        `json:"rank"`
	Summary   Summary       `json:"summary"`
	Sets      []SetMovement `json:"sets"`
	Gainers   []Mover       `json:"gainers"`
	Losers    []Mover       `json:"losers"`
}

func ParseRank(value string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "", "amount":
		return "amount", true
	case "percent":
		return "percent", true
	default:
		return "", false
	}
}

func (repository *Repository) Overview(ctx context.Context, filter OverviewFilter) (Overview, error) {
	filter.SetID = strings.TrimSpace(filter.SetID)
	filter.Edition = strings.TrimSpace(filter.Edition)
	if rank, ok := ParseRank(filter.Rank); ok {
		filter.Rank = rank
	} else {
		filter.Rank = "amount"
	}
	conditions := movementConditions(filter.Condition)
	allConditions := filter.Condition == AllConditions
	tx, err := repository.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return Overview{}, fmt.Errorf("begin market overview: %w", err)
	}
	defer tx.Rollback(ctx)

	var asOf *time.Time
	if err := tx.QueryRow(ctx, `
		SELECT max(as_of)
		FROM market_snapshot_status
		WHERE condition = ANY($1::text[])
	`, conditions).Scan(&asOf); err != nil {
		return Overview{}, fmt.Errorf("query market date: %w", err)
	}

	overview := Overview{
		Period:    filter.Period.Key,
		Condition: filter.Condition,
		Rank:      filter.Rank,
		Sets:      make([]SetMovement, 0),
		Gainers:   make([]Mover, 0),
		Losers:    make([]Mover, 0),
	}
	if asOf == nil {
		return overview, nil
	}
	overview.Summary.AsOf = asOf.Format(time.DateOnly)

	rows, err := tx.Query(ctx, `
		SELECT
			v.id,
			c.id,
			c.name,
			c.number,
			s.id,
			s.name,
			s.logo_url,
			s.symbol_url,
			coalesce(
				catalog_printing_image_url(c.id, v.edition, v.finish, v.language),
				c.image_url
			),
			v.edition,
			v.printing,
			v.finish,
			v.language,
			movement.condition,
			movement.start_date,
			movement.start_price::double precision,
			movement.end_date,
			movement.end_price::double precision,
			movement.change_amount::double precision,
			movement.change_percent::double precision,
			movement.observation_count,
			movement.signal
		FROM market_variant_movements movement
		JOIN catalog_card_variants v ON v.id = movement.variant_id
		JOIN catalog_cards c ON c.id = v.card_id
		JOIN catalog_sets s ON s.id = c.set_id
		WHERE movement.period = $1
		  AND movement.condition = ANY($2::text[])
		  AND (NOT $5 OR (movement.as_of = $6 AND ($1 <> '1d' OR movement.end_date = $6)))
		  AND (
			$3 = ''
			OR movement.set_id = $3
			OR EXISTS (
				SELECT 1
				FROM catalog_set_printing_memberships membership
				WHERE membership.set_id = $3
				  AND membership.card_id = v.card_id
				  AND membership.printing_edition = v.edition
			)
		  )
		  AND ($4 = '' OR v.edition = $4)
	`, filter.Period.Key, conditions, filter.SetID, filter.Edition, allConditions, asOf)
	if err != nil {
		return Overview{}, fmt.Errorf("query market movement: %w", err)
	}
	defer rows.Close()

	movers := make([]Mover, 0)
	for rows.Next() {
		var mover Mover
		var startDate time.Time
		var endDate time.Time
		if err := rows.Scan(
			&mover.VariantID,
			&mover.CardID,
			&mover.CardName,
			&mover.CardNumber,
			&mover.SetID,
			&mover.SetName,
			&mover.SetLogoURL,
			&mover.SetSymbolURL,
			&mover.ImageURL,
			&mover.Edition,
			&mover.Printing,
			&mover.finish,
			&mover.language,
			&mover.Condition,
			&startDate,
			&mover.StartPrice,
			&endDate,
			&mover.EndPrice,
			&mover.ChangeAmount,
			&mover.ChangePercent,
			&mover.ObservationCount,
			&mover.Signal,
		); err != nil {
			return Overview{}, fmt.Errorf("scan market movement: %w", err)
		}
		mover.StartDate = startDate.Format(time.DateOnly)
		mover.EndDate = endDate.Format(time.DateOnly)
		movers = append(movers, mover)
	}
	if err := rows.Err(); err != nil {
		return Overview{}, fmt.Errorf("read market movement: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Overview{}, fmt.Errorf("finish market overview: %w", err)
	}

	setAssignments, err := repository.setMovementAssignments(ctx, filter.SetID)
	if err != nil {
		return Overview{}, err
	}
	comparisons := movers
	if allConditions {
		comparisons = averageConditions(movers)
	}
	overview.Summary = summarize(asOf.Format(time.DateOnly), comparisons)
	overview.Sets = summarizeSets(
		comparisons,
		setAssignments,
		filter.SetID,
		filter.Edition,
		filter.Rank,
	)

	sort.Slice(movers, func(i, j int) bool {
		if filter.Rank == "percent" {
			return movers[i].ChangePercent > movers[j].ChangePercent
		}
		return movers[i].ChangeAmount > movers[j].ChangeAmount
	})
	for _, mover := range movers {
		if mover.ChangeAmount > 0 && len(overview.Gainers) < filter.Limit {
			overview.Gainers = append(overview.Gainers, mover)
		}
	}
	sort.Slice(movers, func(i, j int) bool {
		if filter.Rank == "percent" {
			return movers[i].ChangePercent < movers[j].ChangePercent
		}
		return movers[i].ChangeAmount < movers[j].ChangeAmount
	})
	for _, mover := range movers {
		if mover.ChangeAmount < 0 && len(overview.Losers) < filter.Limit {
			overview.Losers = append(overview.Losers, mover)
		}
	}

	return overview, nil
}

func movementConditions(condition string) []string {
	if condition == AllConditions {
		return rawConditions
	}
	return []string{condition}
}

func averageConditions(movers []Mover) []Mover {
	type printingKey struct{ card, edition, finish, language string }
	byPrinting := make(map[printingKey]map[string]Mover)
	for _, mover := range movers {
		key := printingKey{mover.CardID, mover.Edition, mover.finish, mover.language}
		if byPrinting[key] == nil {
			byPrinting[key] = make(map[string]Mover)
		}
		previous, ok := byPrinting[key][mover.Condition]
		if !ok || mover.EndDate > previous.EndDate || mover.EndDate == previous.EndDate && mover.VariantID < previous.VariantID {
			byPrinting[key][mover.Condition] = mover
		}
	}
	averages := make([]Mover, 0, len(byPrinting))
	for _, quotes := range byPrinting {
		var average Mover
		var changeCents int64
		for _, condition := range rawConditions {
			if mover, ok := quotes[condition]; ok {
				average.CardID, average.Edition = mover.CardID, mover.Edition
				average.SetID, average.SetName = mover.SetID, mover.SetName
				average.SetLogoURL, average.SetSymbolURL = mover.SetLogoURL, mover.SetSymbolURL
				average.StartPrice += mover.StartPrice
				average.EndPrice += mover.EndPrice
				changeCents += int64(math.Round(mover.ChangeAmount * 100))
				average.ChangePercent += mover.ChangePercent
			}
		}
		count := float64(len(quotes))
		average.StartPrice /= count
		average.EndPrice /= count
		// Keep fractional cents for breadth. Offsetting changes must cancel exactly.
		average.ChangeAmount = float64(changeCents) / (100 * count)
		average.ChangePercent /= count
		averages = append(averages, average)
	}
	return averages
}

func summarize(asOf string, movers []Mover) Summary {
	summary := Summary{AsOf: asOf, EvaluatedVariants: len(movers)}
	amounts := make([]float64, 0, len(movers))
	percents := make([]float64, 0, len(movers))
	for _, mover := range movers {
		amounts = append(amounts, mover.ChangeAmount)
		percents = append(percents, mover.ChangePercent)
		switch {
		case mover.ChangeAmount > 0:
			summary.RisingVariants++
		case mover.ChangeAmount < 0:
			summary.FallingVariants++
		default:
			summary.UnchangedVariants++
		}
	}
	if len(percents) == 0 {
		return summary
	}
	sort.Float64s(amounts)
	sort.Float64s(percents)
	middle := len(percents) / 2
	if len(percents)%2 == 0 {
		summary.MedianChangeAmount = roundMoney((amounts[middle-1] + amounts[middle]) / 2)
		summary.MedianChangePercent = roundPercent((percents[middle-1] + percents[middle]) / 2)
	} else {
		summary.MedianChangeAmount = roundMoney(amounts[middle])
		summary.MedianChangePercent = roundPercent(percents[middle])
	}
	return summary
}

func roundMoney(value float64) float64 {
	return math.Round(value*100) / 100
}

func roundPercent(value float64) float64 {
	return math.Round(value*100) / 100
}
