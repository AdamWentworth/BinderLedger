package market

import (
	"context"
	"fmt"
	"math"
	"sort"
)

type SetMovement struct {
	SetID         string  `json:"setId"`
	SetName       string  `json:"setName"`
	Edition       string  `json:"edition"`
	LogoURL       *string `json:"logoUrl"`
	SymbolURL     *string `json:"symbolUrl"`
	StartValue    float64 `json:"startValue"`
	EndValue      float64 `json:"endValue"`
	ChangeAmount  float64 `json:"changeAmount"`
	ChangePercent float64 `json:"changePercent"`
	VariantCount  int     `json:"variantCount"`
}

type setMovementAssignment struct {
	SetID     string
	SetName   string
	Edition   string
	LogoURL   *string
	SymbolURL *string
}

func (repository *Repository) setMovementAssignments(
	ctx context.Context,
	setID string,
) (map[string][]setMovementAssignment, error) {
	rows, err := repository.db.Query(ctx, `
		SELECT
			membership.card_id,
			membership.printing_edition,
			catalog_set.id,
			catalog_set.name,
			membership.catalog_edition,
			catalog_set.logo_url,
			catalog_set.symbol_url
		FROM catalog_set_printing_memberships membership
		JOIN catalog_sets catalog_set ON catalog_set.id = membership.set_id
		WHERE $1 = '' OR membership.set_id = $1
		ORDER BY membership.card_id, membership.printing_edition, catalog_set.display_order, catalog_set.name
	`, setID)
	if err != nil {
		return nil, fmt.Errorf("query market set memberships: %w", err)
	}
	defer rows.Close()

	assignments := make(map[string][]setMovementAssignment)
	for rows.Next() {
		var cardID, printingEdition string
		var assignment setMovementAssignment
		if err := rows.Scan(
			&cardID,
			&printingEdition,
			&assignment.SetID,
			&assignment.SetName,
			&assignment.Edition,
			&assignment.LogoURL,
			&assignment.SymbolURL,
		); err != nil {
			return nil, fmt.Errorf("scan market set membership: %w", err)
		}
		key := setMovementAssignmentKey(cardID, printingEdition)
		assignments[key] = append(assignments[key], assignment)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read market set memberships: %w", err)
	}
	return assignments, nil
}

func summarizeSets(
	movers []Mover,
	assignments map[string][]setMovementAssignment,
	filterSetID string,
	filterEdition string,
	rank string,
) []SetMovement {
	bySet := make(map[string]*SetMovement)
	for _, mover := range movers {
		moverSets := make([]setMovementAssignment, 0, 2)
		if filterSetID == "" || mover.SetID == filterSetID {
			moverSets = append(moverSets, setMovementAssignment{
				SetID:     mover.SetID,
				SetName:   mover.SetName,
				Edition:   mover.Edition,
				LogoURL:   mover.SetLogoURL,
				SymbolURL: mover.SetSymbolURL,
			})
		}
		moverSets = append(
			moverSets,
			assignments[setMovementAssignmentKey(mover.CardID, mover.Edition)]...,
		)

		seen := make(map[string]struct{}, len(moverSets))
		for _, assignment := range moverSets {
			if filterEdition != "" && assignment.Edition != filterEdition {
				continue
			}
			key := assignment.SetID + "\x00" + assignment.Edition
			if _, exists := seen[key]; exists {
				continue
			}
			seen[key] = struct{}{}
			set := bySet[key]
			if set == nil {
				set = &SetMovement{
					SetID:     assignment.SetID,
					SetName:   assignment.SetName,
					Edition:   assignment.Edition,
					LogoURL:   assignment.LogoURL,
					SymbolURL: assignment.SymbolURL,
				}
				bySet[key] = set
			}
			set.StartValue += mover.StartPrice
			set.EndValue += mover.EndPrice
			set.VariantCount++
		}
	}

	sets := make([]SetMovement, 0, len(bySet))
	for _, set := range bySet {
		set.StartValue = roundMoney(set.StartValue)
		set.EndValue = roundMoney(set.EndValue)
		set.ChangeAmount = roundMoney(set.EndValue - set.StartValue)
		if set.StartValue > 0 {
			set.ChangePercent = roundPercent(set.ChangeAmount / set.StartValue * 100)
		}
		sets = append(sets, *set)
	}
	sort.Slice(sets, func(i, j int) bool {
		if rank == "amount" {
			if math.Abs(sets[i].ChangeAmount) != math.Abs(sets[j].ChangeAmount) {
				return math.Abs(sets[i].ChangeAmount) > math.Abs(sets[j].ChangeAmount)
			}
		} else if math.Abs(sets[i].ChangePercent) != math.Abs(sets[j].ChangePercent) {
			return math.Abs(sets[i].ChangePercent) > math.Abs(sets[j].ChangePercent)
		}
		if sets[i].SetName != sets[j].SetName {
			return sets[i].SetName < sets[j].SetName
		}
		return sets[i].Edition < sets[j].Edition
	})
	return sets
}

func setMovementAssignmentKey(cardID, printingEdition string) string {
	return cardID + "\x00" + printingEdition
}
