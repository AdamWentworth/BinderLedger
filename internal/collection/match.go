package collection

import (
	"regexp"
	"strings"
)

type catalogKey struct {
	setID  string
	number string
}

type printing struct {
	setID    string
	cardID   string
	name     string
	number   string
	edition  string
	finish   string
	language string
}

type matchedRow struct {
	row      exportRow
	printing printing
}

type ImportResult struct {
	Rows            int  `json:"rows"`
	Copies          int  `json:"copies"`
	MatchedRows     int  `json:"matchedRows"`
	MatchedCopies   int  `json:"matchedCopies"`
	DeferredCopies  int  `json:"deferredCopies"`
	MatchedFolders  int  `json:"matchedFolders"`
	ImportedCopies  int  `json:"importedCopies"`
	AlreadyImported bool `json:"alreadyImported"`
}

// The aliases cover the legacy set codes in the collection export. Special
// releases require a reviewed mapping before they can match.
var exportSetSlugs = map[string]string{
	"BASE1": "base-set", "BASE1S": "base-set-shadowless", "BASE2": "jungle",
	"BASE3": "fossil", "BASE4": "base-set-2", "BASE5": "team-rocket",
	"BASEP": "wotc-promo", "WOTCP": "wotc-promo", "GYM1": "gym-heroes",
	"NEO1": "neo-genesis", "NEO2": "neo-discovery", "NEO3": "neo-revelation",
	"NEO4": "neo-destiny", "LEGC": "legendary-collection", "EC1": "expedition",
	"EC2": "aquapolis", "RS": "ex-ruby-and-sapphire", "SS": "ex-sandstorm",
	"DR": "ex-dragon", "HL": "ex-hidden-legends", "RG": "ex-firered-leafgreen",
	"EXBS": "ex-battle-stadium", "TRR": "ex-team-rocket-returns", "EM": "ex-emerald",
	"UF": "ex-unseen-forces", "DS": "ex-delta-species", "LM": "ex-legend-maker",
	"HP": "ex-holon-phantoms", "CG": "ex-crystal-guardians", "DF": "ex-dragon-frontiers",
	"PK": "ex-power-keepers",
}

func matchExport(export Export, catalog map[catalogKey][]printing) ([]matchedRow, ImportResult) {
	result := ImportResult{Rows: len(export.rows)}
	var matches []matchedRow
	folders := make(map[string]struct{})
	for _, row := range export.rows {
		result.Copies += row.quantity
		candidate, ok := matchPrinting(row, catalog)
		if !ok {
			result.DeferredCopies += row.quantity
			continue
		}
		result.MatchedCopies += row.quantity
		folders[row.folder] = struct{}{}
		matches = append(matches, matchedRow{row: row, printing: candidate})
	}
	result.MatchedRows = len(matches)
	result.MatchedFolders = len(folders)
	return matches, result
}

func matchPrinting(row exportRow, catalog map[catalogKey][]printing) (printing, bool) {
	slug, mapped := exportSetSlugs[row.setCode]
	if !mapped || row.number == "" || strings.EqualFold(row.folder, "Graded Cards") {
		return printing{}, false
	}
	edition := "Unlimited"
	if row.printing == "1st Edition" {
		edition = "First Edition"
		if row.setCode == "BASE1" || row.setCode == "BASE1S" {
			slug = "base-set-first-edition"
		}
	} else if row.setCode == "BASE1S" {
		edition = "Shadowless"
	}

	number := normalizeNumber(row.number)
	name := normalizeName(row.name, number, row.setCode)
	if number == "" || name == "" {
		return printing{}, false
	}
	var matched printing
	var cardID string
	for _, candidate := range catalog[catalogKey{slug + "-pokemon", number}] {
		if normalizeName(candidate.name, number, row.setCode) != name {
			continue
		}
		if cardID != "" && cardID != candidate.cardID {
			return printing{}, false
		}
		cardID = candidate.cardID
		if candidate.edition != edition || !strings.EqualFold(candidate.language, row.language) {
			continue
		}
		switch row.printing {
		case "Reverse Holo":
			if candidate.finish != "Reverse Holofoil" {
				continue
			}
		case "Normal", "1st Edition":
			if candidate.finish != "Normal" && candidate.finish != "Holofoil" {
				continue
			}
		default:
			return printing{}, false
		}
		if matched.cardID != "" {
			return printing{}, false
		}
		matched = candidate
	}
	return matched, matched.cardID != ""
}

var numberPattern = regexp.MustCompile(`^([a-z]*)0+([0-9].*)$`)
var printedNumberSuffix = regexp.MustCompile(`\s*(?:\(([0-9]+)\)|-\s*([0-9]+)\s*/\s*[0-9]+)(\s*\(|\s*$)`)
var levelSuffix = regexp.MustCompile(`\s+lv\.?\s*[0-9]+\b`)
var nameMarks = strings.NewReplacer("♀", " f ", "♂", " m ", "δ", " delta species ", "é", "e")

var energyNames = map[string]string{
	"basic {da} energy": "darkness energy (special)",
	"basic {li} energy": "lightning energy",
	"basic {fg} energy": "fighting energy",
	"basic {fi} energy": "fire energy",
	"basic {gr} energy": "grass energy",
	"basic {ps} energy": "psychic energy",
	"basic {wa} energy": "water energy",
}

func normalizeNumber(value string) string {
	numerator, _, _ := strings.Cut(value, "/")
	numerator = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(numerator)), "#")
	return numberPattern.ReplaceAllString(numerator, "$1$2")
}

func normalizeName(value, number, setCode string) string {
	value = nameMarks.Replace(strings.ToLower(value))
	value = levelSuffix.ReplaceAllString(value, "")
	value = printedNumberSuffix.ReplaceAllStringFunc(value, func(suffix string) string {
		parts := printedNumberSuffix.FindStringSubmatch(suffix)
		if normalizeNumber(parts[1]+parts[2]) == number {
			return parts[3]
		}
		return suffix
	})
	value = strings.TrimSpace(value)
	if setCode == "BASEP" {
		value = strings.TrimSuffix(value, " (movie promo)")
	}
	if name, ok := energyNames[value]; ok {
		value = name
	}
	return strings.Map(func(character rune) rune {
		if character >= 'a' && character <= 'z' || character >= '0' && character <= '9' {
			return character
		}
		return -1
	}, value)
}
