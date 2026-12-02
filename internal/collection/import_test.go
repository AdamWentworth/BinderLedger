package collection

import (
	"strings"
	"testing"
)

func TestExportMatchesOnlyAnExactPrinting(t *testing.T) {
	input := "\ufeff\"sep=,\"\r\n" + `Folder Name,Quantity,Card Name,Set Code,Card Number,Condition,Printing,Language,Price Bought,Date Bought,MARKET
First Editions Base Set,1,Charmander LV. 10,BASE1S,46,NearMint,1st Edition,English,5.00,2023-03-11,128.16
Old Extras,2,Charmander,BASE1S,046,Excellent,1st Edition,English,0.00,2023-03-11,128.16
EX Era cards,1,Blastoise ex,RG,104,NearMint,Normal,English,5.00,2023-03-11,120.00
Wizards of the Coast Promos,1,Ancient Mew,WOTCP,,NearMint,Normal,English,,,
Neo Era cards,1,Kingdra,NEO1,8,NearMint,Normal,Japanese,,,
Graded Cards,1,Charmander,BASE1S,46,NearMint,1st Edition,English,,,
`
	export, err := ReadExport(strings.NewReader(input))
	if err != nil {
		t.Fatal(err)
	}
	catalog := map[catalogKey][]printing{
		{"base-set-first-edition-pokemon", "46"}: {
			{setID: "base-set-first-edition-pokemon", cardID: "first-edition-charmander", name: "Charmander (46)", edition: "First Edition", finish: "Normal", language: "English"},
		},
		{"ex-firered-leafgreen-pokemon", "104"}: {
			{cardID: "blastoise-ex", name: "Blastoise ex", edition: "Unlimited", finish: "Normal", language: "English"},
			{cardID: "blastoise-ex", name: "Blastoise ex", edition: "Unlimited", finish: "Holofoil", language: "English"},
		},
		{"neo-genesis-pokemon", "8"}: {
			{cardID: "kingdra", name: "Kingdra", edition: "Unlimited", finish: "Holofoil", language: "English"},
		},
	}
	matches, result := matchExport(export, catalog)
	if result.Rows != 6 || result.Copies != 7 || result.MatchedCopies != 3 ||
		result.DeferredCopies != 4 || result.MatchedFolders != 2 || len(matches) != 2 {
		t.Fatalf("unexpected import result: %+v", result)
	}
	first, second := matches[0], matches[1]
	if first.printing.cardID != "first-edition-charmander" ||
		first.row.line != 3 || first.row.purchaseAmount != "5.00" || first.row.purchasedOn != "2023-03-11" ||
		first.row.marketCondition() != "Near Mint" || second.row.condition != "Excellent" ||
		second.row.marketCondition() != "" || second.row.folder != "Old Extras" {
		t.Fatalf("unexpected matches: %+v", matches)
	}
}

func TestMatchPrintingPreservesVariantQualifiers(t *testing.T) {
	row := exportRow{
		name: "Pikachu", setCode: "WOTCP", number: "60",
		printing: "Normal", language: "English",
	}
	catalog := map[catalogKey][]printing{
		{"wotc-promo-pokemon", "60"}: {
			{cardID: "w-stamped-pikachu", name: "Pikachu [W Stamped]", edition: "Unlimited", finish: "Normal", language: "English"},
		},
	}
	if _, ok := matchPrinting(row, catalog); ok {
		t.Fatal("an unspecified stamp must not match a stamped promo")
	}
}
