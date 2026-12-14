package catalog

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrEditionUnavailable = errors.New("edition is unavailable for this set")

type Repository struct {
	db *pgxpool.Pool
}

func NewRepository(db *pgxpool.Pool) *Repository {
	return &Repository{db: db}
}

type Set struct {
	ID                    string         `json:"id"`
	Name                  string         `json:"name"`
	ReleaseDate           *string        `json:"releaseDate"`
	LogoURL               *string        `json:"logoUrl"`
	SymbolURL             *string        `json:"symbolUrl"`
	Editions              []string       `json:"editions"`
	EditionPrintingCounts map[string]int `json:"editionPrintingCounts"`
	DeclaredCardCount     *int           `json:"declaredCardCount"`
	CardCount             int            `json:"cardCount"`
	PrintingCount         int            `json:"printingCount"`
	SharedCardCount       int            `json:"sharedCardCount"`
	SharedPrintingCount   int            `json:"sharedPrintingCount"`
	VariantCount          int            `json:"variantCount"`
	MinimumPrice          *float64       `json:"minimumPrice"`
	MaximumPrice          *float64       `json:"maximumPrice"`
}

type Variant struct {
	ID             string   `json:"id"`
	Printing       string   `json:"printing"`
	Edition        string   `json:"edition"`
	Finish         string   `json:"finish"`
	Condition      string   `json:"condition"`
	Language       string   `json:"language"`
	SourceProvider string   `json:"sourceProvider"`
	CurrentPrice   *float64 `json:"currentPrice"`
}

type Card struct {
	ID                 string    `json:"id"`
	Name               string    `json:"name"`
	Number             *string   `json:"number"`
	Rarity             *string   `json:"rarity"`
	TCGPlayerProductID *int64    `json:"tcgplayerProductId"`
	ImageURL           *string   `json:"imageUrl"`
	SetID              string    `json:"setId"`
	SetName            string    `json:"setName"`
	Variants           []Variant `json:"variants"`
}

type CardFilter struct {
	SetID  string
	Query  string
	Limit  int
	Offset int
}

type CardPage struct {
	Cards  []Card `json:"cards"`
	Total  int    `json:"total"`
	Limit  int    `json:"limit"`
	Offset int    `json:"offset"`
}

func (repository *Repository) ListSets(ctx context.Context) ([]Set, error) {
	rows, err := repository.db.Query(ctx, `
		SELECT
			s.id,
			s.name,
			to_char(s.release_date, 'YYYY-MM-DD'),
			s.logo_url,
			s.symbol_url,
			coalesce(array_agg(DISTINCT v.edition) FILTER (WHERE v.edition IS NOT NULL), '{}'),
			s.declared_card_count,
			count(DISTINCT c.id)::integer,
			count(DISTINCT (c.id, v.edition, v.finish, v.language))
				FILTER (WHERE v.id IS NOT NULL)::integer,
			coalesce((
				SELECT count(DISTINCT membership.card_id)::integer
				FROM catalog_set_printing_memberships membership
				WHERE membership.set_id = s.id
			), 0),
			coalesce((
				SELECT count(DISTINCT (
					membership.card_id,
					variant.finish,
					variant.language
				))::integer
				FROM catalog_set_printing_memberships membership
				JOIN catalog_card_variants variant
				  ON variant.card_id = membership.card_id
				 AND variant.edition = membership.printing_edition
				WHERE membership.set_id = s.id
			), 0),
			count(v.id)::integer,
			min(v.current_price)::double precision,
			max(v.current_price)::double precision
		FROM catalog_sets s
		LEFT JOIN catalog_cards c ON c.set_id = s.id
		LEFT JOIN catalog_card_variants v ON v.card_id = c.id
		GROUP BY s.id
		ORDER BY s.release_date NULLS LAST, s.display_order, s.name
	`)
	if err != nil {
		return nil, fmt.Errorf("query catalog sets: %w", err)
	}
	defer rows.Close()

	sets := make([]Set, 0)
	setIndex := make(map[string]int)
	for rows.Next() {
		var set Set
		if err := rows.Scan(
			&set.ID,
			&set.Name,
			&set.ReleaseDate,
			&set.LogoURL,
			&set.SymbolURL,
			&set.Editions,
			&set.DeclaredCardCount,
			&set.CardCount,
			&set.PrintingCount,
			&set.SharedCardCount,
			&set.SharedPrintingCount,
			&set.VariantCount,
			&set.MinimumPrice,
			&set.MaximumPrice,
		); err != nil {
			return nil, fmt.Errorf("scan catalog set: %w", err)
		}
		sortEditions(set.Editions)
		set.EditionPrintingCounts = make(map[string]int, len(set.Editions))
		setIndex[set.ID] = len(sets)
		sets = append(sets, set)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read catalog sets: %w", err)
	}
	rows.Close()

	editionRows, err := repository.db.Query(ctx, `
		WITH set_printings AS (
			SELECT
				card.set_id,
				variant.edition AS catalog_edition,
				card.id AS card_id,
				variant.finish,
				variant.language
			FROM catalog_cards card
			JOIN catalog_card_variants variant ON variant.card_id = card.id

			UNION

			SELECT
				membership.set_id,
				membership.catalog_edition,
				membership.card_id,
				variant.finish,
				variant.language
			FROM catalog_set_printing_memberships membership
			JOIN catalog_card_variants variant
			  ON variant.card_id = membership.card_id
			 AND variant.edition = membership.printing_edition
		)
		SELECT set_id, catalog_edition, count(*)::integer
		FROM set_printings
		GROUP BY set_id, catalog_edition
		ORDER BY set_id, catalog_edition
	`)
	if err != nil {
		return nil, fmt.Errorf("query catalog edition printing counts: %w", err)
	}
	defer editionRows.Close()
	for editionRows.Next() {
		var setID, edition string
		var count int
		if err := editionRows.Scan(&setID, &edition, &count); err != nil {
			return nil, fmt.Errorf("scan catalog edition printing count: %w", err)
		}
		if index, ok := setIndex[setID]; ok {
			sets[index].EditionPrintingCounts[edition] = count
		}
	}
	if err := editionRows.Err(); err != nil {
		return nil, fmt.Errorf("read catalog edition printing counts: %w", err)
	}
	return sets, nil
}

func (repository *Repository) ListCards(ctx context.Context, filter CardFilter) (CardPage, error) {
	filter.SetID = strings.TrimSpace(filter.SetID)
	filter.Query = strings.TrimSpace(filter.Query)

	var total int
	if err := repository.db.QueryRow(ctx, `
		SELECT count(*)::integer
		FROM catalog_cards c
		WHERE (
			$1 = ''
			OR c.set_id = $1
			OR EXISTS (
				SELECT 1
				FROM catalog_set_printing_memberships membership
				WHERE membership.set_id = $1
				  AND membership.card_id = c.id
			)
		)
		  AND ($2 = '' OR c.name ILIKE '%' || $2 || '%' OR c.number ILIKE '%' || $2 || '%')
	`, filter.SetID, filter.Query).Scan(&total); err != nil {
		return CardPage{}, fmt.Errorf("count catalog cards: %w", err)
	}

	rows, err := repository.db.Query(ctx, `
		SELECT
			c.id,
			c.name,
			c.number,
			c.rarity,
			c.tcgplayer_product_id,
			c.image_url,
			s.id,
			s.name
		FROM catalog_cards c
		JOIN catalog_sets s ON s.id = c.set_id
		WHERE (
			$1 = ''
			OR c.set_id = $1
			OR EXISTS (
				SELECT 1
				FROM catalog_set_printing_memberships membership
				WHERE membership.set_id = $1
				  AND membership.card_id = c.id
			)
		)
		  AND ($2 = '' OR c.name ILIKE '%' || $2 || '%' OR c.number ILIKE '%' || $2 || '%')
		ORDER BY s.release_date NULLS LAST, s.display_order, s.name, c.number_sort NULLS LAST, c.name
		LIMIT $3 OFFSET $4
	`, filter.SetID, filter.Query, filter.Limit, filter.Offset)
	if err != nil {
		return CardPage{}, fmt.Errorf("query catalog cards: %w", err)
	}
	defer rows.Close()

	cards := make([]Card, 0, filter.Limit)
	cardIndex := make(map[string]int, filter.Limit)
	cardIDs := make([]string, 0, filter.Limit)
	for rows.Next() {
		var card Card
		if err := rows.Scan(
			&card.ID,
			&card.Name,
			&card.Number,
			&card.Rarity,
			&card.TCGPlayerProductID,
			&card.ImageURL,
			&card.SetID,
			&card.SetName,
		); err != nil {
			return CardPage{}, fmt.Errorf("scan catalog card: %w", err)
		}
		card.Variants = make([]Variant, 0)
		cardIndex[card.ID] = len(cards)
		cardIDs = append(cardIDs, card.ID)
		cards = append(cards, card)
	}
	if err := rows.Err(); err != nil {
		return CardPage{}, fmt.Errorf("read catalog cards: %w", err)
	}

	if len(cardIDs) > 0 {
		variantRows, err := repository.db.Query(ctx, `
			SELECT
				card_id,
				id,
				printing,
				edition,
				finish,
				condition,
				language,
				source_provider,
				current_price::double precision
			FROM catalog_card_variants
			WHERE card_id = ANY($1)
			ORDER BY
				card_id,
				printing,
				CASE condition
					WHEN 'Near Mint' THEN 1
					WHEN 'Lightly Played' THEN 2
					WHEN 'Moderately Played' THEN 3
					WHEN 'Heavily Played' THEN 4
					WHEN 'Damaged' THEN 5
					ELSE 6
				END
		`, cardIDs)
		if err != nil {
			return CardPage{}, fmt.Errorf("query card variants: %w", err)
		}
		defer variantRows.Close()

		for variantRows.Next() {
			var cardID string
			var variant Variant
			if err := variantRows.Scan(
				&cardID,
				&variant.ID,
				&variant.Printing,
				&variant.Edition,
				&variant.Finish,
				&variant.Condition,
				&variant.Language,
				&variant.SourceProvider,
				&variant.CurrentPrice,
			); err != nil {
				return CardPage{}, fmt.Errorf("scan card variant: %w", err)
			}
			index, ok := cardIndex[cardID]
			if ok {
				cards[index].Variants = append(cards[index].Variants, variant)
			}
		}
		if err := variantRows.Err(); err != nil {
			return CardPage{}, fmt.Errorf("read card variants: %w", err)
		}
	}

	return CardPage{
		Cards:  cards,
		Total:  total,
		Limit:  filter.Limit,
		Offset: filter.Offset,
	}, nil
}

func sortEditions(editions []string) {
	order := map[string]int{
		"First Edition": 1,
		"Shadowless":    2,
		"Unlimited":     3,
	}
	sort.Slice(editions, func(i, j int) bool {
		if editions[i] == editions[j] {
			return false
		}
		iOrder, iKnown := order[editions[i]]
		jOrder, jKnown := order[editions[j]]
		if iKnown && jKnown {
			return iOrder < jOrder
		}
		if iKnown != jKnown {
			return iKnown
		}
		return editions[i] < editions[j]
	})
}
