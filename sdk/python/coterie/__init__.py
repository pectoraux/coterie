"""
Coterie Platform SDK — Python

Official SDK for integrating with the Coterie platform.
Supports: authentication, payments, wallets, identity, webhooks.

Usage:
    from coterie import CoterieClient
    client = CoterieClient(api_key="your-api-key", base_url="https://app.coterie.app")
    wallet = client.wallets.create("user_123", "tGHS")
    payment = client.payments.create_deposit(wallet_id=wallet["id"], amount=100, currency="tGHS", method="MOBILE_MONEY")
"""

import hashlib
import hmac
import json
import time
import urllib.request
import urllib.error
from typing import Any, Optional


class CoterieError(Exception):
    def __init__(self, message: str, status_code: int, details: Optional[dict] = None):
        super().__init__(message)
        self.status_code = status_code
        self.details = details or {}


class CoterieClient:
    def __init__(self, api_key: str, base_url: str, timeout: int = 30, max_retries: int = 3):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.max_retries = max_retries
        self.wallets = _Wallets(self)
        self.payments = _Payments(self)
        self.transfers = _Transfers(self)
        self.identity = _Identity(self)
        self.webhooks = _Webhooks()

    def _request(self, method: str, path: str, body: Optional[dict] = None) -> dict:
        last_error = None
        for attempt in range(self.max_retries + 1):
            try:
                url = f"{self.base_url}{path}"
                data = json.dumps(body).encode() if body else None
                headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
                if body:
                    headers["Idempotency-Key"] = f"sdk_{int(time.time())}_{attempt}"
                req = urllib.request.Request(url, data=data, headers=headers, method=method)
                with urllib.request.urlopen(req, timeout=self.timeout) as res:
                    return json.loads(res.read())
            except urllib.error.HTTPError as e:
                err_body = json.loads(e.read().decode()) if e.readable() else {}
                raise CoterieError(err_body.get("error", str(e)), e.code, err_body)
            except Exception as e:
                last_error = e
                if attempt < self.max_retries:
                    time.sleep(2 ** attempt)
        raise last_error or CoterieError("Request failed", 500)


class _Wallets:
    def __init__(self, client): self._c = client
    def create(self, user_id, currency): return self._c._request("POST", "/api/v1/wallets", {"userId": user_id, "currency": currency})
    def get(self, wallet_id): return self._c._request("GET", f"/api/v1/wallets/{wallet_id}")


class _Payments:
    def __init__(self, client): self._c = client
    def create_deposit(self, wallet_id, amount, currency, method, mobile_money_provider=None):
        b = {"walletId": wallet_id, "amount": amount, "currency": currency, "method": method, "type": "deposit"}
        if mobile_money_provider: b["mobileMoneyProvider"] = mobile_money_provider
        return self._c._request("POST", "/api/v1/payments", b)
    def create_withdrawal(self, wallet_id, amount, currency, method):
        return self._c._request("POST", "/api/v1/payments", {"walletId": wallet_id, "amount": amount, "currency": currency, "method": method, "type": "withdrawal"})
    def get_status(self, payment_id): return self._c._request("GET", f"/api/v1/payments/{payment_id}")


class _Transfers:
    def __init__(self, client): self._c = client
    def create(self, from_wallet_id, to_wallet_id, amount, currency, memo=None):
        b = {"fromWalletId": from_wallet_id, "toWalletId": to_wallet_id, "amount": amount, "currency": currency}
        if memo: b["memo"] = memo
        return self._c._request("POST", "/api/v1/transfers", b)


class _Identity:
    def __init__(self, client): self._c = client
    def verify(self, user_id, document_type, document_data):
        return self._c._request("POST", "/api/v1/identity/verify", {"userId": user_id, "documentType": document_type, "documentData": document_data})


class _Webhooks:
    @staticmethod
    def verify_signature(raw_body, signature, timestamp, secret):
        expected = hmac.new(secret.encode(), (timestamp + raw_body).encode(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature)
