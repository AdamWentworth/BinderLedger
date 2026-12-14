package catalog

import (
	"context"
	"fmt"
	"strings"
)

type ListingSort string

const (
	ListingSortSetNumber ListingSort = "set_number"
	ListingSortPriceHigh ListingSort = "price_desc"
	ListingSortPriceLow  ListingSort = "price_asc"
	ListingSortNameAZ    ListingSort = "name_asc"
	ListingSortNameZA    ListingSort = "name_desc"

	ValuationKindCondition         = "condition"
	ValuationKindUngradedReference = "ungraded_reference"
)

type Listing struct {
	ID                  string               `json:"id"`
	CardID              string               `json:"cardId"`
	Name                string               `json:"name"`
	Number              *string              `json:"number"`
	Rarity              *string              `json:"rarity"`
	TCGPlayerProductID  *int64               `json:"tcgplayerProductId"`
	ImageURL            *string              `json:"imageUrl"`
	SetID               string               `json:"setId"`
	SetName             string               `json:"setName"`
	Edition             string               `json:"edition"`
	Finish              string               `json:"finish"`
	Language            string               `json:"language"`
	SelectedVariantID   *string              `json:"selectedVariantId"`
	CurrentPrice        *float64             `json:"currentPrice"`
	ValuationKind       *string              `json:"valuationKind"`
	PriceQuality        PriceQuality         `json:"priceQuality"`
	Variants            []Variant            `json:"variants"`
	ValuationReferences []ValuationReference `json:"valuationReferences"`
	trustedDamaged      *float64
	trustedHP           *float64
	trustedMP           *float64
	trustedLP           *float64
	trustedNM           *float64
}

type PriceQuality struct {
	Status string  `json:"status"`
	AsOf   *string `json:"asOf"`
	Reason *string `json:"reason"`
}

type ValuationReference struct {
	ID              string   `json:"id"`
	Kind            string   `json:"kind"`
	Label           string   `json:"label"`
	Grader          *string  `json:"grader"`
	Grade           *string  `json:"grade"`
	Amount          *float64 `json:"amount"`
	Currency        string   `json:"currency"`
	SourceName      string   `json:"sourceName"`
	SourceURL       string   `json:"sourceUrl"`
	PrintingVariant string   `json:"printingVariant"`
	IsPrimary       bool     `json:"isPrimary"`
	CheckedOn       string   `json:"checkedOn"`
	Note            *string  `json:"note"`
}

type ListingFilter struct {
	SetID      string
	Query      string
	Edition    string
	Finish     string
	VariantID  string
	Printing   *PrintingKey
	GradedOnly bool
	Condition  string
	Sort       ListingSort
	Limit      int
	Offset     int
}

type PrintingKey struct {
	CardID   string
	Edition  string
	Finish   string
	Language string
}

type ListingPage struct {
	Listings []Listing      `json:"listings"`
	Total    int            `json:"total"`
	Limit    int            `json:"limit"`
	Offset   int            `json:"offset"`
	Pricing  PricingContext `json:"pricing"`
}

type PricingContext struct {
	Currency string  `json:"currency"`
	AsOf     *string `json:"asOf"`
}

func ParseListingSort(value string) (ListingSort, bool) {
	sortValue := ListingSort(strings.TrimSpace(value))
	if sortValue == "" {
		return ListingSortSetNumber, true
	}
	switch sortValue {
	case ListingSortSetNumber, ListingSortPriceHigh, ListingSortPriceLow, ListingSortNameAZ, ListingSortNameZA:
		return sortValue, true
	default:
		return "", false
	}
}

func (repository *Repository) ListListings(ctx context.Context, filter ListingFilter) (ListingPage, error) {
	filter.SetID = strings.TrimSpace(filter.SetID)
	filter.Query = strings.TrimSpace(filter.Query)
	filter.Edition = strings.TrimSpace(filter.Edition)
	filter.Finish = strings.TrimSpace(filter.Finish)
	filter.VariantID = strings.TrimSpace(filter.VariantID)
	filter.Condition = strings.TrimSpace(filter.Condition)
	var printing PrintingKey
	if filter.Printing != nil {
		printing = *filter.Printing
	}

	page := ListingPage{
		Listings: make([]Listing, 0, filter.Limit),
		Limit:    filter.Limit,
		Offset:   filter.Offset,
		Pricing: PricingContext{
			Currency: "USD",
		},
	}
	if err := repository.db.QueryRow(ctx, `
		SELECT to_char(max(observed_on), 'YYYY-MM-DD')
		FROM price_observations
	`).Scan(&page.Pricing.AsOf); err != nil {
		return ListingPage{}, fmt.Errorf("query catalog pricing context: %w", err)
	}

	rows, err := repository.db.Query(ctx, `
		WITH listings AS (
			SELECT
				c.id AS card_id,
				c.name,
				c.number,
				c.number_sort,
				c.rarity,
				c.tcgplayer_product_id,
				coalesce(
					catalog_printing_image_url(
						c.id,
						quality.edition,
						quality.finish,
						quality.language
					),
					c.image_url
				) AS image_url,
				s.id AS set_id,
				s.name AS set_name,
				s.release_date,
				s.display_order AS set_display_order,
				quality.edition,
				quality.finish,
				quality.language,
				selected.id AS selected_variant_id,
				CASE
					WHEN $5 = 'Near Mint' AND fallback.amount IS NOT NULL
						THEN greatest(
							coalesce(quality.near_mint_price, fallback.amount),
							fallback.amount
						)
					WHEN (quality.status = 'unavailable' OR quality.reason IS NOT NULL)
						AND fallback.amount IS NOT NULL
						THEN fallback.amount
					ELSE CASE $5
						WHEN 'Damaged' THEN quality.damaged_price
						WHEN 'Heavily Played' THEN quality.heavily_played_price
						WHEN 'Moderately Played' THEN quality.moderately_played_price
						WHEN 'Lightly Played' THEN quality.lightly_played_price
						WHEN 'Near Mint' THEN quality.near_mint_price
					END
				END::double precision AS current_price,
				CASE
					WHEN $5 = 'Near Mint'
						AND fallback.amount IS NOT NULL
						AND (quality.near_mint_price IS NULL OR fallback.amount > quality.near_mint_price)
						THEN 'ungraded_reference'
					WHEN $5 <> 'Near Mint'
						AND (quality.status = 'unavailable' OR quality.reason IS NOT NULL)
						AND fallback.amount IS NOT NULL
						THEN 'ungraded_reference'
					WHEN quality.status <> 'unavailable' THEN 'condition'
				END AS valuation_kind,
				quality.status AS price_status,
				to_char(quality.as_of, 'YYYY-MM-DD') AS price_as_of,
				quality.reason AS price_reason,
				quality.damaged_price::double precision,
				quality.heavily_played_price::double precision,
				quality.moderately_played_price::double precision,
				quality.lightly_played_price::double precision,
				quality.near_mint_price::double precision
			FROM catalog_price_quality quality
			JOIN catalog_cards c ON c.id = quality.card_id
			JOIN catalog_sets s ON s.id = c.set_id
			LEFT JOIN LATERAL (
				SELECT v.id
				FROM catalog_card_variants v
				WHERE v.card_id = quality.card_id
				  AND v.edition = quality.edition
				  AND v.finish = quality.finish
				  AND v.language = quality.language
				  AND v.condition = $5
				  AND ($10 = '' OR v.id = $10)
				ORDER BY v.id
				LIMIT 1
			) selected ON true
			LEFT JOIN LATERAL (
				SELECT reference.amount
				FROM catalog_valuation_references reference
				WHERE reference.tcgplayer_product_id = c.tcgplayer_product_id
				  AND reference.edition = quality.edition
				  AND reference.finish = quality.finish
				  AND reference.language = quality.language
				  AND reference.kind = 'ungraded'
				  AND reference.is_primary
				ORDER BY reference.checked_on DESC, reference.sort_order, reference.id
				LIMIT 1
			) fallback ON true
			WHERE (
				$1 = ''
				OR c.set_id = $1
				OR EXISTS (
					SELECT 1
					FROM catalog_set_printing_memberships membership
					WHERE membership.set_id = $1
					  AND membership.card_id = c.id
					  AND membership.printing_edition = quality.edition
					  AND ($3 = '' OR membership.catalog_edition = $3)
				)
			)
			  AND ($2 = '' OR c.name ILIKE '%' || $2 || '%' OR c.number ILIKE '%' || $2 || '%')
			  AND (
				$3 = ''
				OR quality.edition = $3
				OR EXISTS (
					SELECT 1
					FROM catalog_set_printing_memberships membership
					WHERE membership.set_id = $1
					  AND membership.card_id = c.id
					  AND membership.catalog_edition = $3
					  AND membership.printing_edition = quality.edition
				)
			)
			  AND ($4 = '' OR quality.finish = $4)
			  AND ($11 = '' OR (quality.card_id = $11 AND quality.edition = $12
				AND quality.finish = $13 AND quality.language = $14))
			  AND (
				$10 = ''
				OR EXISTS (
					SELECT 1
					FROM catalog_card_variants requested
					WHERE requested.id = $10
					  AND requested.card_id = quality.card_id
					  AND requested.edition = quality.edition
					  AND requested.finish = quality.finish
					  AND requested.language = quality.language
					  AND requested.condition = $5
				)
			  )
			  AND (
				NOT $6
				OR EXISTS (
					SELECT 1
					FROM catalog_valuation_references graded_reference
					WHERE graded_reference.tcgplayer_product_id = c.tcgplayer_product_id
					  AND graded_reference.edition = quality.edition
					  AND graded_reference.finish = quality.finish
					  AND graded_reference.language = quality.language
					  AND graded_reference.kind = 'graded'
				)
			  )
		)
		SELECT
			count(*) OVER()::integer,
			card_id,
			name,
			number,
			rarity,
			tcgplayer_product_id,
			image_url,
			set_id,
			set_name,
			edition,
			finish,
			language,
			selected_variant_id,
			current_price,
			valuation_kind,
			price_status,
			price_as_of,
			price_reason,
			damaged_price,
			heavily_played_price,
			moderately_played_price,
			lightly_played_price,
			near_mint_price
		FROM listings
		ORDER BY
			CASE WHEN $7 = 'price_desc' THEN current_price END DESC NULLS LAST,
			CASE WHEN $7 = 'price_asc' THEN current_price END ASC NULLS LAST,
			CASE WHEN $7 = 'name_asc' THEN lower(name) END ASC,
			CASE WHEN $7 = 'name_desc' THEN lower(name) END DESC,
			CASE WHEN $1 = '' THEN release_date END NULLS LAST,
			CASE WHEN $1 = '' THEN set_display_order END NULLS LAST,
			CASE WHEN $1 = '' THEN set_name END NULLS LAST,
			number_sort NULLS LAST,
			name,
			CASE edition WHEN 'First Edition' THEN 1 WHEN 'Shadowless' THEN 2 WHEN 'Unlimited' THEN 3 ELSE 4 END,
			finish,
			language
		LIMIT $8 OFFSET $9
	`, filter.SetID, filter.Query, filter.Edition, filter.Finish, filter.Condition, filter.GradedOnly,
		filter.Sort, filter.Limit, filter.Offset, filter.VariantID, printing.CardID, printing.Edition,
		printing.Finish, printing.Language)
	if err != nil {
		return ListingPage{}, fmt.Errorf("query catalog listings: %w", err)
	}
	defer rows.Close()

	listingIndex := make(map[string]int, filter.Limit)
	cardIDs := make([]string, 0, filter.Limit)
	seenCardIDs := make(map[string]struct{}, filter.Limit)
	for rows.Next() {
		var listing Listing
		if err := rows.Scan(
			&page.Total,
			&listing.CardID,
			&listing.Name,
			&listing.Number,
			&listing.Rarity,
			&listing.TCGPlayerProductID,
			&listing.ImageURL,
			&listing.SetID,
			&listing.SetName,
			&listing.Edition,
			&listing.Finish,
			&listing.Language,
			&listing.SelectedVariantID,
			&listing.CurrentPrice,
			&listing.ValuationKind,
			&listing.PriceQuality.Status,
			&listing.PriceQuality.AsOf,
			&listing.PriceQuality.Reason,
			&listing.trustedDamaged,
			&listing.trustedHP,
			&listing.trustedMP,
			&listing.trustedLP,
			&listing.trustedNM,
		); err != nil {
			return ListingPage{}, fmt.Errorf("scan catalog listing: %w", err)
		}
		listing.ID = listingKey(listing.CardID, listing.Edition, listing.Finish, listing.Language)
		listing.Variants = make([]Variant, 0, 5)
		listing.ValuationReferences = make([]ValuationReference, 0)
		listingIndex[listing.ID] = len(page.Listings)
		if _, seen := seenCardIDs[listing.CardID]; !seen {
			seenCardIDs[listing.CardID] = struct{}{}
			cardIDs = append(cardIDs, listing.CardID)
		}
		page.Listings = append(page.Listings, listing)
	}
	if err := rows.Err(); err != nil {
		return ListingPage{}, fmt.Errorf("read catalog listings: %w", err)
	}

	if len(cardIDs) == 0 {
		return page, nil
	}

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
			edition,
			finish,
			language,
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
		return ListingPage{}, fmt.Errorf("query listing variants: %w", err)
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
			return ListingPage{}, fmt.Errorf("scan listing variant: %w", err)
		}
		index, ok := listingIndex[listingKey(cardID, variant.Edition, variant.Finish, variant.Language)]
		if ok {
			variant.CurrentPrice = trustedConditionPrice(page.Listings[index], variant.Condition)
			page.Listings[index].Variants = append(page.Listings[index].Variants, variant)
		}
	}
	if err := variantRows.Err(); err != nil {
		return ListingPage{}, fmt.Errorf("read listing variants: %w", err)
	}

	if err := repository.attachValuationReferences(ctx, cardIDs, listingIndex, page.Listings); err != nil {
		return ListingPage{}, err
	}

	return page, nil
}

func (repository *Repository) attachValuationReferences(
	ctx context.Context,
	cardIDs []string,
	listingIndex map[string]int,
	listings []Listing,
) error {
	rows, err := repository.db.Query(ctx, `
		SELECT
			card.id,
			reference.edition,
			reference.finish,
			reference.language,
			reference.id,
			reference.kind,
			reference.label,
			reference.grader,
			reference.grade,
			reference.amount::double precision,
			reference.currency,
			reference.source_name,
			reference.source_url,
			reference.printing_variant,
			reference.is_primary,
			to_char(reference.checked_on, 'YYYY-MM-DD'),
			reference.note
		FROM catalog_valuation_references reference
		JOIN catalog_cards card
		  ON card.tcgplayer_product_id = reference.tcgplayer_product_id
		WHERE card.id = ANY($1)
		ORDER BY
			reference.is_primary DESC,
			reference.printing_variant,
			reference.kind DESC,
			reference.sort_order,
			reference.label
	`, cardIDs)
	if err != nil {
		return fmt.Errorf("query listing valuation references: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var cardID, edition, finish, language string
		var reference ValuationReference
		if err := rows.Scan(
			&cardID,
			&edition,
			&finish,
			&language,
			&reference.ID,
			&reference.Kind,
			&reference.Label,
			&reference.Grader,
			&reference.Grade,
			&reference.Amount,
			&reference.Currency,
			&reference.SourceName,
			&reference.SourceURL,
			&reference.PrintingVariant,
			&reference.IsPrimary,
			&reference.CheckedOn,
			&reference.Note,
		); err != nil {
			return fmt.Errorf("scan listing valuation reference: %w", err)
		}
		index, ok := listingIndex[listingKey(cardID, edition, finish, language)]
		if ok {
			listings[index].ValuationReferences = append(listings[index].ValuationReferences, reference)
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("read listing valuation references: %w", err)
	}
	return nil
}

func listingKey(cardID, edition, finish, language string) string {
	return strings.Join([]string{cardID, edition, finish, language}, ":")
}

func trustedConditionPrice(listing Listing, condition string) *float64 {
	switch condition {
	case "Damaged":
		return listing.trustedDamaged
	case "Heavily Played":
		return listing.trustedHP
	case "Moderately Played":
		return listing.trustedMP
	case "Lightly Played":
		return listing.trustedLP
	case "Near Mint":
		return listing.trustedNM
	default:
		return nil
	}
}
