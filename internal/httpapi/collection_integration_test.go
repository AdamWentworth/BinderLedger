package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/catalog"
	"github.com/AdamWentworth/BinderLedger/internal/collection"
	"github.com/jackc/pgx/v5/pgxpool"
)

func exerciseCollectionEditing(t *testing.T, pool *pgxpool.Pool, handler http.Handler) {
	ctx := context.Background()
	fixture := "collection-edit-" + rand.Text()
	digest := fmt.Sprintf("%064x", rand.Text())
	source := fixture + "-source"
	destination := fixture + "-destination"
	productID := time.Now().UnixNano()
	const symbol = "/api/catalog/images/test-set-symbol.png"
	t.Cleanup(func() {
		for _, cleanup := range []struct{ sql, key string }{
			{`DELETE FROM collection_imports WHERE digest = $1`, digest},
			{`DELETE FROM collection_folders WHERE name = $1`, source},
			{`DELETE FROM collection_folders WHERE name = $1`, destination},
			{`DELETE FROM catalog_sets WHERE id = $1`, fixture},
			{`DELETE FROM catalog_valuation_references WHERE id LIKE $1`, fixture + "-grade-%"},
		} {
			if _, err := pool.Exec(ctx, cleanup.sql, cleanup.key); err != nil {
				t.Errorf("clean collection fixture: %v", err)
			}
		}
	})
	seed := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, args...); err != nil {
			t.Fatalf("seed collection fixture: %v", err)
		}
	}
	seed(`INSERT INTO catalog_sets (id, game, name, provider, source_file, symbol_url)
		VALUES ($1, 'pokemon', $1, 'JustTCG', 'edit-test', $2)`, fixture, symbol)
	seed(`INSERT INTO catalog_cards (id, set_id, name, tcgplayer_product_id) VALUES ($1, $1, 'Fixture card', $2)`, fixture, productID)
	seed(`INSERT INTO catalog_card_variants (id, card_id, printing, edition, finish, condition, language)
		VALUES ($1, $1, 'Holofoil', 'Unlimited', 'Holofoil', 'Near Mint', 'English'),
		       ($1 || '-alt', $1, 'Reverse Holofoil', 'Unlimited', 'Reverse Holofoil', 'Moderately Played', 'English')`, fixture)
	seed(`INSERT INTO catalog_price_quality (card_id, edition, finish, language, status, moderately_played_price)
		VALUES ($1, 'Unlimited', 'Reverse Holofoil', 'English', 'current', 6.50),
		       ($1, 'Unlimited', 'Holofoil', 'English', 'current', 12.50)`, fixture)
	seed(`INSERT INTO catalog_valuation_references
		(id, tcgplayer_product_id, edition, finish, language, kind, label, grade, amount, source_name, source_url, checked_on)
		VALUES ($1 || '-grade-standard', $2, 'Unlimited', 'Holofoil', 'English', 'graded', 'PSA 9', '9', 88,
		        'Fixture', 'https://example.com/fixture', '2025-01-20'),
		       ($1 || '-grade-reverse', $2, 'Unlimited', 'Reverse Holofoil', 'English', 'graded', 'PSA 9', '9', 42,
		        'Fixture', 'https://example.com/fixture', '2025-01-20')`, fixture, productID)
	seed(`INSERT INTO collection_imports (digest) VALUES ($1)`, digest)
	seed(`INSERT INTO collection_folders (name) VALUES ($1), ($2)`, source, destination)
	seed(`INSERT INTO collection_entries
		(import_digest, source_row, folder, quantity, card_id, set_id, edition, finish, language, condition_label)
		VALUES ($1, 2, $2, 1, $3, $3, 'Unlimited', 'Holofoil', 'English', 'Excellent')`, digest, source, fixture)
	seed(`UPDATE collection_folders SET cover_entry_id = (SELECT id FROM collection_entries WHERE import_digest = $1)
		WHERE name = $2`, digest, source)
	var entryID, folderID int64
	if err := pool.QueryRow(ctx, `SELECT entry.id, folder.id FROM collection_entries entry
		CROSS JOIN collection_folders folder WHERE entry.import_digest = $1 AND folder.name = $2`,
		digest, destination).Scan(&entryID, &folderID); err != nil {
		t.Fatal(err)
	}
	call := func(method, path, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(method, path, strings.NewReader(body)))
		if response.Code != status {
			t.Fatalf("%s %s status = %d, body = %s", method, path, response.Code, response.Body.String())
		}
		return response
	}
	path := fmt.Sprintf("/api/collection/entries/%d", entryID)
	choices := call(http.MethodGet, path+"/printings", "", http.StatusOK)
	var printings []collection.Printing
	if err := json.Unmarshal(choices.Body.Bytes(), &printings); err != nil || len(printings) != 2 {
		t.Fatalf("read printings: %#v, %v", printings, err)
	}
	const payload = `{"folderId":%d,"quantity":3,"condition":"Moderately Played","purchaseAmount":"2.25",
		"purchasedOn":"2025-01-20","printing":{"edition":"Unlimited","finish":%q,"language":"English"}}`
	validEdit := fmt.Sprintf(payload, folderID, "Reverse Holofoil")
	invalidCondition := strings.Replace(validEdit, `"condition":"Moderately Played"`, `"condition":"Excellent"`, 1)
	call(http.MethodPatch, path, invalidCondition, http.StatusUnprocessableEntity)
	call(http.MethodPatch, path, fmt.Sprintf(payload, folderID, "Unknown"), http.StatusUnprocessableEntity)
	withoutCondition := fmt.Sprintf(`{"folderId":%d,"quantity":2,"condition":null}`, folderID)
	call(http.MethodPatch, path, withoutCondition, http.StatusNoContent)
	var importedLabel string
	var marketCondition *string
	if err := pool.QueryRow(ctx, `SELECT condition_label, market_condition FROM collection_entries WHERE id = $1`, entryID).
		Scan(&importedLabel, &marketCondition); err != nil || importedLabel != "Excellent" || marketCondition != nil {
		t.Fatalf("omitting condition should preserve the legacy label and leave condition unset: %q, %v, %v", importedLabel, marketCondition, err)
	}
	call(http.MethodPatch, path, validEdit, http.StatusNoContent)
	prices := call(http.MethodGet, path+"/pricing", "", http.StatusOK)
	var listing catalog.Listing
	if err := json.Unmarshal(prices.Body.Bytes(), &listing); err != nil {
		t.Fatal(err)
	}
	if listing.CardID != fixture || listing.Finish != "Reverse Holofoil" || listing.Language != "English" ||
		listing.SelectedVariantID == nil || *listing.SelectedVariantID != fixture+"-alt" || len(listing.Variants) != 1 ||
		listing.Variants[0].CurrentPrice == nil || *listing.Variants[0].CurrentPrice != 6.50 ||
		len(listing.ValuationReferences) != 1 || listing.ValuationReferences[0].Amount == nil ||
		*listing.ValuationReferences[0].Amount != 42 {
		t.Fatalf("owned pricing should use the exact saved printing: %s", prices.Body.String())
	}
	response := call(http.MethodGet, "/api/collection", "", http.StatusOK)
	var overview collection.Overview
	if err := json.Unmarshal(response.Body.Bytes(), &overview); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, entry := range overview.Entries {
		if entry.ID != entryID {
			continue
		}
		found = true
		if entry.Folder != destination || entry.Quantity != 3 || entry.Condition == nil || *entry.Condition != "Moderately Played" ||
			entry.Finish != "Reverse Holofoil" || entry.UnitPrice == nil || *entry.UnitPrice != 6.50 ||
			entry.PurchaseAmount == nil || *entry.PurchaseAmount != "2.25" || entry.PurchasedOn == nil ||
			*entry.PurchasedOn != "2025-01-20" || entry.SetSymbolURL == nil || *entry.SetSymbolURL != symbol {
			t.Errorf("unexpected saved entry: %#v", entry)
		}
	}
	if !found {
		t.Fatal("saved entry missing from overview")
	}
	for _, folder := range overview.Folders {
		if folder.Name == source && folder.CoverEntryID != nil {
			t.Error("moving the card left its old folder cover nominated")
		}
	}

	gradedEdit := fmt.Sprintf(`{"folderId":%d,"quantity":3,"grader":"psa","grade":"9"}`, folderID)
	call(http.MethodPatch, path, gradedEdit, http.StatusNoContent)
	call(http.MethodPatch, path, validEdit, http.StatusUnprocessableEntity)
	readGradedEntry := func() collection.Entry {
		t.Helper()
		payload := call(http.MethodGet, "/api/collection", "", http.StatusOK)
		var refreshed collection.Overview
		if err := json.Unmarshal(payload.Body.Bytes(), &refreshed); err != nil {
			t.Fatal(err)
		}
		for _, entry := range refreshed.Entries {
			if entry.ID == entryID {
				return entry
			}
		}
		t.Fatal("graded entry missing from overview")
		return collection.Entry{}
	}
	graded := readGradedEntry()
	if graded.Grader == nil || *graded.Grader != "PSA" || graded.Grade == nil || *graded.Grade != "9" ||
		graded.Condition != nil || graded.UnitPrice != nil {
		t.Errorf("graded card must keep its grade and exclude generic or raw prices: %#v", graded)
	}
	seed(`UPDATE catalog_valuation_references SET grader = 'PSA' WHERE id = $1 || '-grade-reverse'`, fixture)
	graded = readGradedEntry()
	if graded.UnitPrice == nil || *graded.UnitPrice != 42 || graded.PriceDate == nil || *graded.PriceDate != "2025-01-20" {
		t.Errorf("graded card should use the benchmark for its exact grading company and grade: %#v", graded)
	}
}
