package market

import (
	"context"
	"fmt"
	"math"
	"time"
)

type PricePoint struct {
	Date  string  `json:"date"`
	Price float64 `json:"price"`
}

type Movement struct {
	Amount  float64
	Percent float64
	Signal  string
}

func CalculateMovement(period Period, startPrice, endPrice float64, observations int) Movement {
	amount := roundMoney(endPrice - startPrice)
	percent := 0.0
	if startPrice > 0 {
		percent = roundPercent(amount / startPrice * 100)
	}
	return Movement{
		Amount:  amount,
		Percent: percent,
		Signal:  historySignal(period, observations, percent),
	}
}

type VariantHistory struct {
	VariantID     string       `json:"variantId"`
	CardID        string       `json:"cardId"`
	CardName      string       `json:"cardName"`
	CardNumber    *string      `json:"cardNumber"`
	SetID         string       `json:"setId"`
	SetName       string       `json:"setName"`
	ImageURL      *string      `json:"imageUrl"`
	Printing      string       `json:"printing"`
	Condition     string       `json:"condition"`
	Period        string       `json:"period"`
	StartPrice    *float64     `json:"startPrice"`
	EndPrice      *float64     `json:"endPrice"`
	ChangeAmount  *float64     `json:"changeAmount"`
	ChangePercent *float64     `json:"changePercent"`
	Signal        string       `json:"signal"`
	Points        []PricePoint `json:"points"`
}

func (repository *Repository) VariantHistory(ctx context.Context, variantID string, period Period) (VariantHistory, error) {
	var history VariantHistory
	var asOf *time.Time
	err := repository.db.QueryRow(ctx, `
		SELECT
			v.id,
			c.id,
			c.name,
			c.number,
			s.id,
			s.name,
			coalesce(
				catalog_printing_image_url(c.id, v.edition, v.finish, v.language),
				c.image_url
			),
			v.printing,
			v.condition,
			max(o.observed_on)
		FROM catalog_card_variants v
		JOIN catalog_cards c ON c.id = v.card_id
		JOIN catalog_sets s ON s.id = c.set_id
		LEFT JOIN price_observations o ON o.variant_id = v.id
		WHERE v.id = $1
		GROUP BY v.id, c.id, s.id
	`, variantID).Scan(
		&history.VariantID,
		&history.CardID,
		&history.CardName,
		&history.CardNumber,
		&history.SetID,
		&history.SetName,
		&history.ImageURL,
		&history.Printing,
		&history.Condition,
		&asOf,
	)
	if err != nil {
		return VariantHistory{}, err
	}

	history.Period = period.Key
	history.Points = make([]PricePoint, 0)
	if asOf == nil {
		history.Signal = "limited"
		return history, nil
	}

	var startDate *time.Time
	if period.Days > 0 {
		if err := repository.db.QueryRow(ctx, `
			SELECT coalesce(
				(SELECT max(observed_on) FROM price_observations WHERE variant_id = $1 AND observed_on <= $2::date - $3::integer),
				(SELECT min(observed_on) FROM price_observations WHERE variant_id = $1)
			)
		`, variantID, asOf.Format(time.DateOnly), period.Days).Scan(&startDate); err != nil {
			return VariantHistory{}, fmt.Errorf("query history start: %w", err)
		}
	}

	rows, err := repository.db.Query(ctx, `
		SELECT observed_on, price::double precision
		FROM price_observations
		WHERE variant_id = $1
		  AND ($2::date IS NULL OR observed_on >= $2::date)
		ORDER BY observed_on
	`, variantID, startDate)
	if err != nil {
		return VariantHistory{}, fmt.Errorf("query variant history: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var point PricePoint
		var date time.Time
		if err := rows.Scan(&date, &point.Price); err != nil {
			return VariantHistory{}, fmt.Errorf("scan variant history: %w", err)
		}
		point.Date = date.Format(time.DateOnly)
		history.Points = append(history.Points, point)
	}
	if err := rows.Err(); err != nil {
		return VariantHistory{}, fmt.Errorf("read variant history: %w", err)
	}

	if len(history.Points) > 0 {
		startPrice := history.Points[0].Price
		endPrice := history.Points[len(history.Points)-1].Price
		movement := CalculateMovement(period, startPrice, endPrice, len(history.Points))
		history.StartPrice = &startPrice
		history.EndPrice = &endPrice
		history.ChangeAmount = &movement.Amount
		if startPrice > 0 {
			history.ChangePercent = &movement.Percent
			history.Signal = movement.Signal
		} else {
			history.Signal = "limited"
		}
	} else {
		history.Signal = "limited"
	}

	return history, nil
}

func historySignal(period Period, observations int, changePercent float64) string {
	minimumObservations := map[string]int{
		"1d":  2,
		"1w":  4,
		"1m":  15,
		"1y":  180,
		"all": 180,
	}[period.Key]
	if observations < minimumObservations {
		return "limited"
	}
	if math.Abs(changePercent) >= 50 {
		return "volatile"
	}
	return "regular"
}
