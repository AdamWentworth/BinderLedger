package collection

import (
	"bufio"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var purchaseAmountPattern = regexp.MustCompile(`^\d{1,10}(\.\d{1,2})?$`)

type Export struct {
	digest string
	rows   []exportRow
}

type exportRow struct {
	line           int
	folder         string
	quantity       int
	name           string
	setCode        string
	number         string
	condition      string
	printing       string
	language       string
	purchaseAmount string
	purchasedOn    string
}

func ReadExport(input io.Reader) (Export, error) {
	digest := sha256.New()
	source := bufio.NewReader(io.TeeReader(input, digest))
	if prefix, _ := source.Peek(3); string(prefix) == "\ufeff" {
		_, _ = source.Discard(3)
	}

	reader := csv.NewReader(source)
	reader.FieldsPerRecord = -1
	header, err := reader.Read()
	if err != nil {
		return Export{}, fmt.Errorf("read CSV header: %w", err)
	}
	if (len(header) == 1 && header[0] == "sep=,") ||
		(len(header) == 2 && header[0] == "sep=" && header[1] == "") {
		header, err = reader.Read()
		if err != nil {
			return Export{}, fmt.Errorf("read CSV header: %w", err)
		}
	}
	reader.FieldsPerRecord = len(header)

	columns := make(map[string]int)
	for index, label := range header {
		label = strings.TrimSpace(label)
		if _, duplicate := columns[label]; duplicate {
			return Export{}, fmt.Errorf("duplicate CSV column %q", label)
		}
		columns[label] = index
	}
	for _, label := range []string{
		"Folder Name", "Quantity", "Card Name", "Set Code", "Card Number",
		"Condition", "Printing", "Language", "Price Bought", "Date Bought",
	} {
		if _, ok := columns[label]; !ok {
			return Export{}, fmt.Errorf("missing CSV column %q", label)
		}
	}

	var rows []exportRow
	for {
		values, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return Export{}, fmt.Errorf("read collection CSV: %w", err)
		}
		line, _ := reader.FieldPos(0)
		get := func(label string) string { return strings.TrimSpace(values[columns[label]]) }
		quantity, err := strconv.ParseInt(get("Quantity"), 10, 32)
		if err != nil || quantity < 1 {
			return Export{}, fmt.Errorf("CSV row %d: quantity must be a positive integer", line)
		}
		row := exportRow{
			line: line, folder: get("Folder Name"), quantity: int(quantity),
			name: get("Card Name"), setCode: get("Set Code"), number: get("Card Number"),
			condition: get("Condition"), printing: get("Printing"), language: get("Language"),
			purchaseAmount: get("Price Bought"), purchasedOn: get("Date Bought"),
		}
		if row.folder == "" || row.name == "" || row.setCode == "" ||
			row.condition == "" || row.printing == "" || row.language == "" {
			return Export{}, fmt.Errorf("CSV row %d: folder, name, set, condition, printing, and language are required", line)
		}
		if row.purchaseAmount != "" && !purchaseAmountPattern.MatchString(row.purchaseAmount) {
			return Export{}, fmt.Errorf("CSV row %d: invalid purchase amount", line)
		}
		if row.purchasedOn != "" {
			if _, err := time.Parse(time.DateOnly, row.purchasedOn); err != nil {
				return Export{}, fmt.Errorf("CSV row %d: invalid purchase date", line)
			}
		}
		rows = append(rows, row)
	}
	if len(rows) == 0 {
		return Export{}, errors.New("collection CSV contains no cards")
	}
	return Export{digest: hex.EncodeToString(digest.Sum(nil)), rows: rows}, nil
}

func (row exportRow) marketCondition() string {
	switch row.condition {
	case "NearMint":
		return "Near Mint"
	case "LightPlayed":
		return "Lightly Played"
	default:
		return pricedCondition(row.condition)
	}
}
