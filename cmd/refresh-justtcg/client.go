package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type batchLookup struct {
	CardID      string `json:"cardId,omitempty"`
	TCGPlayerID string `json:"tcgplayerId,omitempty"`
}

type providerCard struct {
	ID          string            `json:"id"`
	UUID        string            `json:"uuid"`
	TCGPlayerID string            `json:"tcgplayerId"`
	Variants    []providerVariant `json:"variants"`
}

type providerVariant struct {
	ID                string               `json:"id"`
	UUID              string               `json:"uuid"`
	Condition         string               `json:"condition"`
	Printing          string               `json:"printing"`
	Language          string               `json:"language"`
	Price             *float64             `json:"price"`
	PriceChange24Hour *float64             `json:"priceChange24hr"`
	LastUpdated       int64                `json:"lastUpdated"`
	PriceHistory      []providerPricePoint `json:"priceHistory"`
}

type providerPricePoint struct {
	Price     *float64 `json:"p"`
	Timestamp int64    `json:"t"`
}

type usageMetadata struct {
	APIRequestLimit           int    `json:"apiRequestLimit"`
	APIDailyLimit             int    `json:"apiDailyLimit"`
	APIRequestsUsed           int    `json:"apiRequestsUsed"`
	APIDailyRequestsUsed      int    `json:"apiDailyRequestsUsed"`
	APIRequestsRemaining      int    `json:"apiRequestsRemaining"`
	APIDailyRequestsRemaining int    `json:"apiDailyRequestsRemaining"`
	APIPlan                   string `json:"apiPlan"`
}

type batchResponse struct {
	Data     []providerCard `json:"data"`
	Metadata usageMetadata  `json:"_metadata"`
}

type providerRateLimitError struct {
	detail     string
	retryAfter time.Duration
}

func (err *providerRateLimitError) Error() string {
	return fmt.Sprintf("%s: %s", errRateLimited, err.detail)
}

func (err *providerRateLimitError) Unwrap() error {
	return errRateLimited
}

type justTCGClient struct {
	apiKey        string
	baseURL       string
	httpClient    *http.Client
	delay         time.Duration
	historyWindow string
	lastRequest   time.Time
}

func (client *justTCGClient) batch(ctx context.Context, lookups []batchLookup) (batchResponse, error) {
	if len(lookups) == 0 || len(lookups) > freeTierBatchSize {
		return batchResponse{}, fmt.Errorf("JustTCG batch must contain 1-%d cards", freeTierBatchSize)
	}
	body, err := json.Marshal(lookups)
	if err != nil {
		return batchResponse{}, fmt.Errorf("encode JustTCG batch: %w", err)
	}
	return client.fetch(ctx, http.MethodPost, url.Values{
		"include_price_history": {"true"},
		"priceHistoryDuration":  {client.historyWindow},
	}, body)
}

func (client *justTCGClient) fullHistory(ctx context.Context, productID string) (batchResponse, error) {
	return client.fetch(ctx, http.MethodGet, url.Values{
		"tcgplayerId":           {productID},
		"include_null_prices":   {"true"},
		"include_price_history": {"true"},
		"priceHistoryDuration":  {"1y"},
	}, nil)
}

func (client *justTCGClient) fetch(ctx context.Context, method string, query url.Values, body []byte) (batchResponse, error) {
	if err := client.wait(ctx); err != nil {
		return batchResponse{}, err
	}
	endpoint, err := url.Parse(client.baseURL + "/cards")
	if err != nil {
		return batchResponse{}, fmt.Errorf("parse JustTCG cards URL: %w", err)
	}
	endpoint.RawQuery = query.Encode()
	request, err := http.NewRequestWithContext(
		ctx,
		method,
		endpoint.String(),
		bytes.NewReader(body),
	)
	if err != nil {
		return batchResponse{}, fmt.Errorf("create JustTCG request: %w", err)
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("x-api-key", client.apiKey)
	client.lastRequest = time.Now()

	response, err := client.httpClient.Do(request)
	if err != nil {
		return batchResponse{}, fmt.Errorf("request JustTCG cards: %w", err)
	}
	defer response.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(response.Body, maximumResponseBytes))
	if err != nil {
		return batchResponse{}, fmt.Errorf("read JustTCG response: %w", err)
	}
	if response.StatusCode == http.StatusTooManyRequests {
		detail := providerErrorDetail(responseBody)
		retryAfter := time.Duration(0)
		if seconds, parseErr := strconv.Atoi(response.Header.Get("Retry-After")); parseErr == nil && seconds > 0 {
			retryAfter = time.Duration(seconds) * time.Second
		}
		return batchResponse{}, &providerRateLimitError{detail: detail, retryAfter: retryAfter}
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return batchResponse{}, fmt.Errorf(
			"JustTCG returned HTTP %d: %s",
			response.StatusCode,
			strings.TrimSpace(string(responseBody)),
		)
	}

	var result batchResponse
	decoder := json.NewDecoder(bytes.NewReader(responseBody))
	if err := decoder.Decode(&result); err != nil {
		return batchResponse{}, fmt.Errorf("decode JustTCG response: %w", err)
	}
	return result, nil
}

func (client *justTCGClient) wait(ctx context.Context) error {
	remaining := client.delay - time.Since(client.lastRequest)
	if client.lastRequest.IsZero() || remaining <= 0 {
		return nil
	}
	timer := time.NewTimer(remaining)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func quotaReserveReached(metadata usageMetadata, dailyReserve, monthlyReserve int) bool {
	if metadata.APIPlan == "" {
		return false
	}
	return metadata.APIDailyRequestsRemaining <= dailyReserve ||
		metadata.APIRequestsRemaining <= monthlyReserve
}

func providerErrorDetail(responseBody []byte) string {
	var body struct {
		Error   string `json:"error"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(responseBody, &body); err == nil {
		if strings.TrimSpace(body.Error) != "" {
			return strings.TrimSpace(body.Error)
		}
		if strings.TrimSpace(body.Message) != "" {
			return strings.TrimSpace(body.Message)
		}
	}
	if detail := strings.TrimSpace(string(responseBody)); detail != "" {
		return detail
	}
	return "provider rate limit"
}
