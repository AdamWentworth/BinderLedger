package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"strconv"

	"github.com/AdamWentworth/BinderLedger/internal/catalog"
	"github.com/AdamWentworth/BinderLedger/internal/collection"
	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/jackc/pgx/v5"
)

const (
	maximumCoverBytes  = 5 * 1024 * 1024
	maximumCoverPixels = 16_000_000
)

func (api *API) collectionEntries(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	overview, err := api.collection.Overview(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "collection is unavailable")
		return
	}
	writeJSON(w, http.StatusOK, overview)
}

func (api *API) collectionValueMovements(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	period, ok := market.ParsePeriod(r.URL.Query().Get("period"))
	if !ok || period.Days == 0 {
		writeError(w, http.StatusBadRequest, "period must be 1d, 1w, 1m, or 1y")
		return
	}
	movements, err := api.collection.ValueMovements(r.Context(), period)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "collection value movements are unavailable")
		return
	}
	writeJSON(w, http.StatusOK, movements)
}

func (api *API) collectionEntryPricing(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id, err := strconv.ParseInt(r.PathValue("entryID"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusNotFound, "Collection card was not found.")
		return
	}
	target, err := api.collection.EntryPricingTarget(r.Context(), id)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "Collection card was not found.")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Card pricing is unavailable.")
		return
	}
	page, err := api.catalog.ListListings(r.Context(), catalog.ListingFilter{
		Printing: &catalog.PrintingKey{
			CardID: target.CardID, Edition: target.Edition, Finish: target.Finish, Language: target.Language,
		},
		Condition: target.Condition,
		Sort:      catalog.ListingSortSetNumber,
		Limit:     1,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Card pricing is unavailable.")
		return
	}
	var listing *catalog.Listing
	if len(page.Listings) != 0 {
		listing = &page.Listings[0]
	}
	writeJSON(w, http.StatusOK, listing)
}

func (api *API) collectionAddEntry(w http.ResponseWriter, r *http.Request) {
	var addition collection.EntryAddition
	if !readCollectionChange(w, r, 4096, &addition) {
		return
	}
	if err := addition.Validate(); err != nil {
		writeError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	id, err := api.collection.AddEntry(r.Context(), addition)
	switch {
	case errors.Is(err, collection.ErrUnknownFolder), errors.Is(err, collection.ErrUnknownPrinting):
		writeError(w, http.StatusUnprocessableEntity, err.Error())
	case err != nil:
		writeError(w, http.StatusInternalServerError, "The card could not be added to the collection.")
	default:
		writeJSON(w, http.StatusCreated, struct {
			ID int64 `json:"id"`
		}{ID: id})
	}
}

func (api *API) collectionEntryPrintings(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id, err := strconv.ParseInt(r.PathValue("entryID"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusNotFound, "Collection card was not found.")
		return
	}
	printings, err := api.collection.EntryPrintings(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Catalog printings could not be loaded.")
		return
	}
	writeJSON(w, http.StatusOK, printings)
}

func (api *API) collectionUpdateEntry(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("entryID"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusNotFound, "Collection card was not found.")
		return
	}
	var edit collection.EntryEdit
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&edit); err != nil {
		writeError(w, http.StatusBadRequest, "The card details could not be read.")
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "Send one card edit at a time.")
		return
	}
	if err := edit.Validate(); err != nil {
		writeError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	err = api.collection.UpdateEntry(r.Context(), id, edit)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "Collection card was not found.")
	case errors.Is(err, collection.ErrUnknownFolder), errors.Is(err, collection.ErrUnknownPrinting), errors.Is(err, collection.ErrGradedCondition):
		writeError(w, http.StatusUnprocessableEntity, err.Error())
	case err != nil:
		writeError(w, http.StatusInternalServerError, "The card details could not be saved.")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (api *API) collectionSetEntryCondition(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("entryID"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusNotFound, "Collection card was not found.")
		return
	}
	var request struct {
		Condition string `json:"condition"`
	}
	if !readCollectionChange(w, r, 4096, &request) {
		return
	}
	switch err := api.collection.SetEntryCondition(r.Context(), id, request.Condition); {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "Collection card was not found.")
	case errors.Is(err, collection.ErrInvalidCondition), errors.Is(err, collection.ErrGradedCondition):
		writeError(w, http.StatusUnprocessableEntity, err.Error())
	case err != nil:
		writeError(w, http.StatusInternalServerError, "The condition could not be saved.")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (api *API) collectionMoveEntries(w http.ResponseWriter, r *http.Request) {
	var request struct {
		EntryIDs []int64 `json:"entryIds"`
		FolderID int64   `json:"folderId"`
	}
	if !readCollectionChange(w, r, 256*1024, &request) {
		return
	}
	if request.FolderID <= 0 || len(request.EntryIDs) == 0 {
		writeError(w, http.StatusUnprocessableEntity, "Select cards and choose a destination folder.")
		return
	}
	selected := make(map[int64]bool, len(request.EntryIDs))
	for _, id := range request.EntryIDs {
		if id <= 0 || selected[id] {
			writeError(w, http.StatusUnprocessableEntity, "Select each card once.")
			return
		}
		selected[id] = true
	}
	switch err := api.collection.MoveEntries(r.Context(), request.EntryIDs, request.FolderID); {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusConflict, "A selected card is unavailable. Refresh your collection and try again.")
	case errors.Is(err, collection.ErrUnknownFolder):
		writeError(w, http.StatusUnprocessableEntity, err.Error())
	case err != nil:
		writeError(w, http.StatusInternalServerError, "The selected cards could not be moved.")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (api *API) collectionSaveFolder(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Name string `json:"name"`
	}
	if !readCollectionChange(w, r, 4096, &request) {
		return
	}
	var created collection.Folder
	var err error
	if r.Method == http.MethodPost {
		created, err = api.collection.CreateFolder(r.Context(), request.Name)
	} else {
		id, parseErr := strconv.ParseInt(r.PathValue("folderID"), 10, 64)
		if parseErr != nil || id <= 0 {
			writeError(w, http.StatusNotFound, "Collection folder was not found.")
			return
		}
		err = api.collection.RenameFolder(r.Context(), id, request.Name)
	}
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "Collection folder was not found.")
	case errors.Is(err, collection.ErrInvalidFolderName):
		writeError(w, http.StatusUnprocessableEntity, err.Error())
	case errors.Is(err, collection.ErrFolderNameTaken):
		writeError(w, http.StatusConflict, err.Error())
	case err != nil:
		writeError(w, http.StatusInternalServerError, "The folder could not be saved.")
	case r.Method == http.MethodPost:
		writeJSON(w, http.StatusCreated, created)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func readCollectionChange(w http.ResponseWriter, r *http.Request, limit int64, change any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(change); err != nil {
		writeError(w, http.StatusBadRequest, "The collection change could not be read.")
		return false
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "Send one collection change at a time.")
		return false
	}
	return true
}

func (api *API) collectionFolderCover(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id, err := strconv.ParseInt(r.PathValue("folderID"), 10, 64)
	if err != nil || id <= 0 {
		http.NotFound(w, r)
		return
	}
	data, contentType, err := api.collection.FolderCover(r.Context(), id)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "folder cover is unavailable")
		return
	}

	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

func (api *API) collectionUpdateFolderCover(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("folderID"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusNotFound, "collection folder was not found")
		return
	}
	var data []byte
	var contentType string
	if r.Method == http.MethodPost {
		data, err = io.ReadAll(http.MaxBytesReader(w, r.Body, maximumCoverBytes))
		var sizeErr *http.MaxBytesError
		if errors.As(err, &sizeErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "Choose a cover image no larger than 5 MB.")
			return
		}
		if err != nil {
			writeError(w, http.StatusBadRequest, "The cover image could not be read.")
			return
		}
		contentType = http.DetectContentType(data)
		if contentType != "image/jpeg" && contentType != "image/png" {
			writeError(w, http.StatusUnsupportedMediaType, "Choose a JPEG or PNG image.")
			return
		}
		config, _, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || config.Width <= 0 || config.Height <= 0 {
			writeError(w, http.StatusUnsupportedMediaType, "The cover image is damaged or incomplete.")
			return
		}
		if config.Width > maximumCoverPixels/config.Height {
			writeError(w, http.StatusUnprocessableEntity, "Choose a cover image with fewer than 16 million pixels.")
			return
		}
		if _, _, err := image.Decode(bytes.NewReader(data)); err != nil {
			writeError(w, http.StatusUnsupportedMediaType, "The cover image is damaged or incomplete.")
			return
		}
	}

	saved, err := api.collection.SetFolderCover(r.Context(), id, data, contentType)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "The folder cover could not be saved.")
		return
	}
	if !saved {
		writeError(w, http.StatusNotFound, "collection folder was not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (api *API) collectionNominateCover(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("folderID"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusNotFound, "collection folder was not found")
		return
	}
	var request struct {
		EntryID int64 `json:"entryId"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	if err := decoder.Decode(&request); err != nil || request.EntryID <= 0 {
		writeError(w, http.StatusBadRequest, "Choose a card from this folder.")
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "Choose one card as the folder cover.")
		return
	}

	saved, err := api.collection.NominateCover(r.Context(), id, request.EntryID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "The folder cover could not be saved.")
		return
	}
	if !saved {
		writeError(w, http.StatusNotFound, "The selected card does not belong to this folder.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (api *API) collectionReorderFolders(w http.ResponseWriter, r *http.Request) {
	var request struct {
		FolderIDs []int64 `json:"folderIds"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&request); err != nil || len(request.FolderIDs) == 0 {
		writeError(w, http.StatusBadRequest, "Send an ordered list of folder IDs.")
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "Send one folder order at a time.")
		return
	}

	saved, err := api.collection.ReorderFolders(r.Context(), request.FolderIDs)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "The folder order could not be saved.")
		return
	}
	if !saved {
		writeError(w, http.StatusConflict, "The folder list changed. Cancel and reopen reordering to try again.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
