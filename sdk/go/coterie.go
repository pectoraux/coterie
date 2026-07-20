// Coterie Platform SDK — Go
//
// Official SDK for integrating with the Coterie platform.
// Supports: authentication, payments, wallets, identity, webhooks.
//
// Usage:
//   client := coterie.NewClient("your-api-key", "https://app.coterie.app")
//   wallet, err := client.Wallets.Create("user_123", "tGHS")
//   payment, err := client.Payments.CreateDeposit(&DepositParams{WalletID: wallet.ID, Amount: 100, Currency: "tGHS", Method: "MOBILE_MONEY"})

package coterie

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

type Client struct {
	APIKey     string
	BaseURL    string
	HTTPClient *http.Client
	MaxRetries int
	Wallets    *WalletsService
	Payments   *PaymentsService
	Transfers  *TransfersService
	Identity   *IdentityService
}

type APIError struct {
	StatusCode int
	Message    string
	Details    map[string]interface{}
}

func (e *APIError) Error() string { return fmt.Sprintf("coterie: %s (status %d)", e.Message, e.StatusCode) }

func NewClient(apiKey, baseURL string) *Client {
	c := &Client{APIKey: apiKey, BaseURL: baseURL, HTTPClient: &http.Client{Timeout: 30 * time.Second}, MaxRetries: 3}
	c.Wallets = &WalletsService{client: c}
	c.Payments = &PaymentsService{client: c}
	c.Transfers = &TransfersService{client: c}
	c.Identity = &IdentityService{client: c}
	return c
}

func (c *Client) request(method, path string, body interface{}) (map[string]interface{}, error) {
	var lastErr error
	for attempt := 0; attempt <= c.MaxRetries; attempt++ {
		var bodyReader io.Reader
		if body != nil {
			jsonBody, _ := json.Marshal(body)
			bodyReader = bytes.NewReader(jsonBody)
		}
		req, _ := http.NewRequest(method, c.BaseURL+path, bodyReader)
		req.Header.Set("Authorization", "Bearer "+c.APIKey)
		req.Header.Set("Content-Type", "application/json")
		res, err := c.HTTPClient.Do(req)
		if err != nil { lastErr = err; time.Sleep(time.Duration(1<<attempt) * time.Second); continue }
		defer res.Body.Close()
		var result map[string]interface{}
		json.NewDecoder(res.Body).Decode(&result)
		if res.StatusCode >= 400 { return nil, &APIError{StatusCode: res.StatusCode, Message: fmt.Sprint(result["error"]), Details: result} }
		return result, nil
	}
	return nil, lastErr
}

type WalletsService struct{ client *Client }
func (s *WalletsService) Create(userID, currency string) (map[string]interface{}, error) {
	return s.client.request("POST", "/api/v1/wallets", map[string]string{"userId": userID, "currency": currency})
}
func (s *WalletsService) Get(walletID string) (map[string]interface{}, error) {
	return s.client.request("GET", "/api/v1/wallets/"+walletID, nil)
}

type PaymentsService struct{ client *Client }
type DepositParams struct { WalletID string; Amount float64; Currency string; Method string; MobileMoneyProvider string }
func (s *PaymentsService) CreateDeposit(p *DepositParams) (map[string]interface{}, error) {
	body := map[string]interface{}{"walletId": p.WalletID, "amount": p.Amount, "currency": p.Currency, "method": p.Method, "type": "deposit"}
	if p.MobileMoneyProvider != "" { body["mobileMoneyProvider"] = p.MobileMoneyProvider }
	return s.client.request("POST", "/api/v1/payments", body)
}

type TransfersService struct{ client *Client }
type TransferParams struct { FromWalletID, ToWalletID string; Amount float64; Currency, Memo string }
func (s *TransfersService) Create(p *TransferParams) (map[string]interface{}, error) {
	return s.client.request("POST", "/api/v1/transfers", map[string]interface{}{"fromWalletId": p.FromWalletID, "toWalletId": p.ToWalletID, "amount": p.Amount, "currency": p.Currency, "memo": p.Memo})
}

type IdentityService struct{ client *Client }
func (s *IdentityService) Verify(userID, documentType string, documentData map[string]interface{}) (map[string]interface{}, error) {
	return s.client.request("POST", "/api/v1/identity/verify", map[string]interface{}{"userId": userID, "documentType": documentType, "documentData": documentData})
}

func VerifyWebhookSignature(rawBody, signature, timestamp, secret string) bool {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestamp + rawBody))
	expected := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(expected), []byte(signature))
}
