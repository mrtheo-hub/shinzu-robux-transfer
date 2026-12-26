# Shinzu Robux Transfer

A self-hosted API that resolves a Roblox username and submits a Robux transfer from one Roblox Plus account. The API stores transfer results in SQLite so a caller can retry its HTTP request with the same idempotency key. The repository follows the standalone layout of [Shinzu Payment Gateway](https://github.com/mrtheo-hub/shinzu-payment-gateway).

The transfer adapter uses Roblox's undocumented web endpoints. Supported accounts and recipients must meet Roblox's transfer requirements. Use it for permitted transfers from your own account. Keep verification and approval in Roblox. See [Roblox transfer requirements](https://en.help.roblox.com/hc/en-us/articles/48510707796756-Sending-and-Receiving-Robux) and the [Roblox Terms of Use](https://en.help.roblox.com/hc/en-us/articles/115004647846-Roblox-Terms-of-Use).

## Run locally

Requires Node.js 22.13 or newer. Run `npm test` to exercise the gateway with mocked Roblox responses. It needs no Roblox credentials.

1. Copy `.env.example` to `.env`. Generate an independent API key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
2. Set `ROBLOX_SENDER_ID` to your Roblox numeric user ID and `ROBLOX_SESSION_COOKIE` to the raw session cookie value for that account. Protect `.env` like an account password.
3. Set `MAX_ROBUX_PER_TRANSFER` to the maximum amount the API may submit per request. Roblox applies its own account limits.
4. Run `npm start`. The service listens on `127.0.0.1:8788` by default. Run it on the same trusted host as the calling backend and retain `data/transfers.sqlite` across restarts.

## API

| Method | Path | Request |
| --- | --- | --- |
| GET | `/v1/health` | Local process health |
| POST | `/v1/transfers` | Bearer key, JSON `{ "username": "Example_User", "robux": 25 }`, and an `Idempotency-Key` header |
| GET | `/v1/transfers/:id` | Bearer key and the original idempotency key as `:id` |

Example POST request. Check the actual recipient and amount before submitting. Roblox transfers are final.

```bash
curl http://127.0.0.1:8788/v1/transfers \
  -H "Authorization: Bearer ${API_KEY}" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: example-transfer-01' \
  -d '{"username":"Example_User","robux":25}'
```

Use the same key for every attempt to submit the same transfer. Keys contain 8 to 100 ASCII letters, digits, underscores, or hyphens. Changing the recipient or amount under an existing key returns HTTP 409. A new record returns HTTP 201, a saved record returns HTTP 200, and an active request in the same process returns HTTP 202. Read the response's `status` to determine the transfer outcome.

| Status | Meaning |
| --- | --- |
| `processing` | A request is in progress. Poll by the same key. |
| `sent` | Roblox accepted the transfer. |
| `action_required` | Roblox requested verification, parental approval, or another action. Check Roblox before taking further action. |
| `failed` | The request failed before submission or Roblox refused it. |
| `unknown` | Submission was interrupted or its result could not be confirmed. Reconcile in Roblox transaction history using the stored `transfer_id` when available. Creating a new key could send twice. |

## Security and license

Keep the port on loopback and the bearer key server-side. The transfer journal contains recipient usernames, amounts, and upstream IDs. Treat it as private data and preserve it with SQLite-aware backups.

Report vulnerabilities through [private vulnerability reporting](https://github.com/mrtheo-hub/shinzu-robux-transfer/security/advisories/new). Open a GitHub issue for ordinary bugs with synthetic account and transfer details.

[MIT](LICENSE)
