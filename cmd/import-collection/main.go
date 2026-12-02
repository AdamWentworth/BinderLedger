package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/collection"
	"github.com/AdamWentworth/BinderLedger/internal/config"
	"github.com/AdamWentworth/BinderLedger/internal/database"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	flags := flag.NewFlagSet("binderledger-import-collection", flag.ContinueOnError)
	path := flags.String("csv", "", "path to the collection CSV export")
	expected := flags.Int("apply-copies", 0, "import only if exactly this many copies match (default: read-only preview)")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *path == "" || *expected < 0 || flags.NArg() != 0 {
		return errors.New("provide -csv and optionally a positive -apply-copies count")
	}

	file, err := os.Open(*path)
	if err != nil {
		return err
	}
	defer file.Close()
	export, err := collection.ReadExport(file)
	if err != nil {
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	db, err := database.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()
	result, err := collection.New(db).Import(ctx, export, *expected)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(result)
}
