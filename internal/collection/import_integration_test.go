package collection

import (
	"bytes"
	"errors"
	"strings"
	"testing"

	"github.com/AdamWentworth/BinderLedger/internal/testdb"
	"github.com/jackc/pgx/v5"
)

func TestDatabaseImportAndFolderPreferences(t *testing.T) {
	db, _ := testdb.Open(t)
	ctx := t.Context()
	repo := New(db)
	if _, err := db.Exec(ctx, `
		INSERT INTO catalog_sets (id,name,game,provider,source_file)
		VALUES ('base-set-first-edition-pokemon','Test','Pokemon','JustTCG','test')
		ON CONFLICT (id) DO NOTHING;
		INSERT INTO catalog_cards (id,set_id,name,number)
		VALUES ('card','base-set-first-edition-pokemon','Charmander','46');
		INSERT INTO catalog_card_variants
			(id,card_id,edition,printing,condition,language,current_price)
		VALUES ('nm','card','First Edition','1st Edition','Near Mint','English',12);
	`); err != nil {
		t.Fatal(err)
	}

	export, err := ReadExport(strings.NewReader(`Folder Name,Quantity,Card Name,Set Code,Card Number,Condition,Printing,Language,Price Bought,Date Bought
Base,2,Charmander,BASE1S,046,NearMint,1st Edition,English,5.00,2023-03-11
Extras,1,Unidentified,BASE1S,99,NearMint,1st Edition,English,,
`))
	if err != nil {
		t.Fatal(err)
	}
	preview, err := repo.Import(ctx, export, 0)
	if err != nil || preview.MatchedCopies != 2 || preview.DeferredCopies != 1 || preview.ImportedCopies != 0 {
		t.Fatalf("preview: %+v, %v", preview, err)
	}
	if _, err := repo.Import(ctx, export, 3); err == nil {
		t.Fatal("accepted a mismatched copy count")
	}
	if before, err := repo.Overview(ctx); err != nil || len(before.Entries) != 0 || len(before.Folders) != 0 {
		t.Fatalf("preview or rejected import wrote data: %+v, %v", before, err)
	}
	result, err := repo.Import(ctx, export, 2)
	if err != nil || result.ImportedCopies != 2 || result.AlreadyImported {
		t.Fatalf("import: %+v, %v", result, err)
	}
	read := func() Overview {
		t.Helper()
		view, err := New(db).Overview(ctx)
		if err != nil || len(view.Folders) != 2 || len(view.Entries) != 1 {
			t.Fatalf("saved collection: %+v, %v", view, err)
		}
		return view
	}
	view := read()
	entry := view.Entries[0]
	if entry.CardID != "card" || entry.Quantity != 2 || entry.PurchasedOn == nil || *entry.PurchasedOn != "2023-03-11" ||
		entry.Condition == nil || *entry.Condition != "Near Mint" {
		t.Fatalf("wrong copy or metadata: %+v", entry)
	}
	base, extras := view.Folders[0].ID, view.Folders[1].ID
	if ok, err := repo.ReorderFolders(ctx, []int64{extras, base}); err != nil || !ok {
		t.Fatalf("reorder: %v, %v", ok, err)
	}
	for _, ids := range [][]int64{{base}, {base, base}, {base, -1}} {
		if ok, err := repo.ReorderFolders(ctx, ids); err != nil || ok {
			t.Fatalf("invalid order %v: %v, %v", ids, ok, err)
		}
	}
	if read().Folders[0].ID != extras {
		t.Fatal("invalid reorder replaced saved order")
	}

	image := []byte("cover bytes")
	if ok, err := repo.SetFolderCover(ctx, base, image, "image/png"); err != nil || !ok {
		t.Fatalf("upload: %v, %v", ok, err)
	}
	data, mime, err := repo.FolderCover(ctx, base)
	if err != nil || !bytes.Equal(data, image) || mime != "image/png" || read().Folders[1].CoverURL == nil {
		t.Fatalf("read cover: %q, %s, %v", data, mime, err)
	}
	if ok, err := repo.NominateCover(ctx, extras, entry.ID); err != nil || ok {
		t.Fatalf("cross-folder nomination: %v, %v", ok, err)
	}
	if ok, err := repo.NominateCover(ctx, base, entry.ID); err != nil || !ok {
		t.Fatalf("nominate: %v, %v", ok, err)
	}
	if _, _, err := repo.FolderCover(ctx, base); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("old upload remains: %v", err)
	}

	if err := repo.RenameFolder(ctx, base, "Originals"); err != nil {
		t.Fatal(err)
	}
	replay, err := repo.Import(ctx, export, 2)
	if err != nil || !replay.AlreadyImported || replay.ImportedCopies != 0 {
		t.Fatalf("duplicate import: %+v, %v", replay, err)
	}
	view = read()
	folder := view.Folders[1]
	if folder.ID != base || folder.Name != "Originals" || folder.CoverEntryID == nil || *folder.CoverEntryID != entry.ID ||
		folder.CoverURL != nil || view.Entries[0].Folder != "Originals" {
		t.Fatalf("reimport changed folder preferences: %+v", view)
	}
}
