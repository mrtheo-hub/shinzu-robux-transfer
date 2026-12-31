# Shinzu Robux Transfer

[![Tests](https://github.com/mrtheo-hub/shinzu-robux-transfer/actions/workflows/ci.yml/badge.svg)](https://github.com/mrtheo-hub/shinzu-robux-transfer/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/mrtheo-hub/shinzu-robux-transfer)](https://github.com/mrtheo-hub/shinzu-robux-transfer/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

Self-hosted Node.js API that automatically submits a Robux transfer by username from one eligible Roblox Plus account. SQLite records each transfer so a caller can retry the same HTTP request without sending twice.

> **Beta.** This project is still under development. Try the simulator first and use the live gateway with caution. The software is provided as is, without warranty. The authors and copyright holders disclaim liability as described in the [MIT License](LICENSE).

[Open the browser simulator](https://mrtheo-hub.github.io/shinzu-robux-transfer/) · [Quick start](#quick-start) · [API reference](#api-reference) · [Bahasa Indonesia](#bahasa-indonesia)

[![Simulator with a saved transfer and its JSON response](docs/simulator.webp)](https://mrtheo-hub.github.io/shinzu-robux-transfer/)

The simulator runs entirely in your browser. Try a successful transfer, a verification prompt, a parental approval request, a refusal, or a lost response. Submit the same key again to see the saved result. [Simulator source](demo/).

This project uses undocumented Roblox web endpoints and may need updates when Roblox changes them. Use it for permitted transfers from your own account. Roblox applies eligibility, account limits, and approval requirements. See [Roblox Support](https://en.help.roblox.com/hc/en-us/articles/48510707796756-Sending-and-Receiving-Robux) and the [Roblox Terms of Use](https://en.help.roblox.com/hc/en-us/articles/115004647846-Roblox-Terms-of-Use).

## Transfer flow

1. Verify the sender session and resolve the recipient's canonical username and account ID.
2. Reserve an idempotency key in SQLite and store the Roblox transfer ID before submitting.
3. Submit to Roblox and record the result. If Roblox requests approval or the response is lost, the saved status tells the caller how to proceed.
4. Check the recipient's Roblox history and balance when an integration needs proof that the Robux became available.

In a live 10 Robux test, the gateway returned `sent` and both accounts showed matching transfer entries. The recipient also showed 10 Pending Robux, so the transfer was recorded before the funds became available. Account names and transfer identifiers are omitted from this public report.

## Quick start

Requires Node.js 22.13 or newer. The service uses Node's built-in SQLite module.

```sh
git clone https://github.com/mrtheo-hub/shinzu-robux-transfer.git
cd shinzu-robux-transfer
npm ci
npm test
npm run try -- unknown
```

`try` starts the real HTTP gateway with an in-memory journal and simulated Roblox responses. Available scenarios are `sent`, `verification`, `approval`, `unknown`, and `refused`. Run `npm run demo` for a local copy of the browser simulator at `http://127.0.0.1:8790`.

### Run the live gateway

1. Copy `.env.example` to `.env` using `cp .env.example .env` on macOS/Linux or `Copy-Item .env.example .env` in PowerShell.
2. Generate a random API key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Add your sender's numeric Roblox user ID and the raw session cookie value to the local `.env`.
3. Run `npm start`. In a second terminal, run `npm run check:sender` to check the session's account identity. This check does not transfer Robux or establish eligibility.
4. Resolve the recipient and confirm the account and amount before submitting a transfer. Roblox transfers are final.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `API_KEY` | Required | Random bearer key of at least 32 printable characters without spaces |
| `ROBLOX_SENDER_ID` | Required | Numeric user ID the session must match |
| `ROBLOX_SESSION_COOKIE` | Required | Raw value of the sender's `.ROBLOSECURITY` cookie |
| `PORT` | `8788` | Live gateway port on `127.0.0.1` |
| `MAX_ROBUX_PER_TRANSFER` | `100` | Local amount cap per new transfer |
| `DEMO_PORT` | `8790` | Local browser simulator port, supplied through the shell |

## API reference

Base URL is `http://127.0.0.1:8788`. All routes except health require `Authorization: Bearer <API_KEY>`.

Import [openapi.yaml](openapi.yaml) into an API client to explore the request and response schemas.

| Method | Route | Response |
| --- | --- | --- |
| GET | `/v1/health` | `200 {"ok":true}` for local process health |
| GET | `/v1/sender` | Session status, matching account ID and username if available, and local transfer cap |
| GET | `/v1/recipients/:username` | Canonical `username`, numeric `id`, and `display_name` |
| POST | `/v1/transfers` | Transfer record. Requires `Content-Type: application/json`, `Idempotency-Key`, and JSON `username` and `robux` |
| GET | `/v1/transfers/:key` | Transfer record by the original idempotency key |
| GET | `/v1/transfers/:key/history` | Look up an `unknown` transfer in the sender's Roblox history by its saved transfer ID |

### Submit and check a transfer

Use the same key for every submission attempt of one logical transfer. A key contains 8–100 letters, digits, underscores, or hyphens. `robux` must be a positive integer within the configured cap and the username must be the Roblox username.

Set the caller's `SHINZU_API_KEY` environment variable to the same secret configured as `API_KEY` in the gateway. The gateway's `.env` does not set variables in a separate terminal or backend. Examples use fictional usernames. Replace them only when you intend to send real Robux.

```sh
curl http://127.0.0.1:8788/v1/transfers \
  -H "Authorization: Bearer ${SHINZU_API_KEY}" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: example-transfer-01' \
  -d '{"username":"Example_User","robux":25}'
```

PowerShell status lookup using the same key

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8788/v1/transfers/example-transfer-01' `
  -Headers @{ Authorization = "Bearer $env:SHINZU_API_KEY" }
```

A new record returns HTTP 201. A lookup or replay returns HTTP 200 for a saved result or 202 while the original request is in progress. Use `status` for submission and `recipient_credit` for the gateway's available evidence about the recipient.

```json
{
  "id": "example-transfer-01",
  "username": "example_user",
  "robux": 25,
  "status": "sent",
  "reason": null,
  "transfer_id": "RXT-example",
  "created_at": "2026-12-27T12:00:00.000Z",
  "recipient_credit": "unverified"
}
```

| Status | How to handle it |
| --- | --- |
| `processing` | The transfer is queued or in progress. Poll with the original key. |
| `sent` | Roblox accepted the submission. Check the recipient independently if spendable credit matters. |
| `action_required` | Check Roblox for verification, parental approval, or another requested action. |
| `failed` | The request failed before submission or Roblox refused it. Check `reason`. |
| `unknown` | Reconcile the transfer in Roblox transaction history before sending again. Use `transfer_id` when present. |

Transfers are processed one at a time within a gateway instance. Transfer details use `transfer_id: null` until Roblox returns a transfer request ID. The service stores the ID before asking Roblox to send. Roblox history may show the same ID without the `RXT-` prefix. Check the history for an interrupted transfer before submitting again.

`recipient_credit` is `pending_approval` when Roblox explicitly requests parental approval. Otherwise it is `unverified`. A recipient may still have Pending Robux after a `sent` response if Roblox did not include approval information in the submission response. The gateway records the submission and does not poll the recipient's account.

### Check an unknown transfer

Call `GET /v1/transfers/:key/history` with the original key and bearer token. The gateway looks up the saved `transfer_id` in up to 10 pages of the configured sender's CurrencyTransfer history. The lookup has an eight-second time limit and leaves the saved transfer record untouched.

| `history_status` | Meaning |
| --- | --- |
| `outgoing_found` | The sender's history contains a matching debit. Check Roblox for any refund and whether the recipient can spend the Robux. |
| `not_found` | The available history ended without a matching debit. Reconcile in Roblox before sending again. |
| `inconclusive` | The search did not reach the end of the history. Reconcile in Roblox before sending again. |

HTTP 409 means the transfer is active, has already settled, or has no saved transfer ID. HTTP 502 means the gateway could not read Roblox history. The history lookup never sends or retries a transfer.

### Transfer reasons

Transfer responses can also include `failure_reason` (the numeric Roblox `failureReason`) and `error_message` (sanitized Roblox error text, capped at 200 characters). These fields are saved with the outcome and returned by status checks and idempotent replays when available. Verification challenge messages are omitted. Treat the message as plain text and use `status` and `reason` for automation. Roblox does not publish a mapping for the web transfer codes.

| Transfer reason | Operator action |
| --- | --- |
| `sender_session_mismatch`, `sender_check_failed` | Verify the configured sender and session with `npm run check:sender`. |
| `lookup_failed`, `recipient_not_found`, `recipient_is_sender` | Use the recipient lookup endpoint and confirm the intended account ID. |
| `verification_required`, `parental_approval`, `roblox_action_required` | Complete the applicable Roblox flow and check the history before attempting another submission. |
| `initiate_refused`, `process_refused`, `preflight_failed` | Check the configured sender, recipient, account limits, and Roblox status. |
| `process_unconfirmed`, `interrupted` | Keep the original key and reconcile against Roblox transaction history. |

### Error responses

Transport and validation errors use `{"error":"code"}`. Upstream transfer outcomes use the transfer record above.

| HTTP | Codes |
| --- | --- |
| 400 | `invalid_username`, `invalid_idempotency_key`, `invalid_json`, `invalid_transfer` |
| 401 | `unauthorized` |
| 403 | `forbidden_host` |
| 404 | `not_found`, `recipient_not_found` |
| 409 | `idempotency_conflict` when the key is already paired with another username or amount |
| 413 | `body_too_large` above 4 KiB |
| 415 | `unsupported_content_type` |
| 500 | `internal_error` |
| 502 | `lookup_failed` or sender record with `reason: "sender_check_failed"` |

### Backend example

```js
// Persist transferKey with your transfer record before the first request.
const response = await fetch('http://127.0.0.1:8788/v1/transfers', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.SHINZU_API_KEY,
    'Content-Type': 'application/json',
    'Idempotency-Key': transferKey
  },
  body: JSON.stringify({ username, robux }),
  signal: AbortSignal.timeout(30000)
});
const result = await response.json();
if (!response.ok) throw new Error(result.error);
// status describes submission. Confirm recipient credit separately if needed.
```

See [llms-full.txt](llms-full.txt) for the plain-text integration contract and a Python example.

## Operations

- Keep the gateway on loopback and the API key in a trusted backend. A caller with the key can spend the configured account's Robux.
- Preserve `data/transfers.sqlite` across restarts and upgrades. Use SQLite-aware backups, or stop the app before copying its data. Restoring an old backup can remove keys for transfers Roblox already processed.
- If the caller times out, look up the original key. Reusing it is safe. Creating a new key can create a second transfer.
- On `sender_session_mismatch`, check the account ID and update the local session if needed. Restart the gateway after configuration changes.
- To verify receipt, sign in as the recipient, open My Transactions, and match the sender, amount, and timestamp under **Robux Transfers Received**. Check **Pending Robux** and available balance before marking the credit complete. [Roblox My Transactions](https://www.roblox.com/transactions).

## FAQ

**Can I run the demo without a Roblox account?** Yes. The browser simulator and `npm run try` use simulated responses.

**Does `session_valid` mean I can send?** It means the configured session matches the expected sender. Roblox decides eligibility, available balance, limits, and approval when you submit.

**How does the gateway handle a CSRF 403?** It can retry an authenticated transfer request once when Roblox returns a different CSRF token of 1 to 4096 visible ASCII characters. Challenge headers, approval responses, and explicit failure reasons take precedence. A JSON body with an errors list can still qualify for retry.

**What if the gateway returns `unknown`?** Check the sender's Roblox transaction history and confirm where the Robux went before you send again. The API does not retry a submission with an uncertain result.

## Bahasa Indonesia

> **Beta.** Proyek ini masih dalam pengembangan. Coba simulator dulu dan gunakan gateway untuk transfer sungguhan dengan hati-hati. Perangkat lunak ini disediakan apa adanya, tanpa jaminan. Pengembang dan pemegang hak cipta tidak bertanggung jawab atas dampak penggunaan sesuai ketentuan [Lisensi MIT](LICENSE).

Mau coba alurnya dulu? Buka [simulator](https://mrtheo-hub.github.io/shinzu-robux-transfer/) atau jalankan `npm run try -- verification`. Keduanya memakai data simulasi dan tidak butuh akun.

Untuk transfer sungguhan, isi `.env`, jalankan `npm start`, lalu cek akun dengan `npm run check:sender`. Cek username penerima sebelum kirim. Simpan satu `Idempotency-Key` per transfer. Status `sent` berarti Roblox menerima pengiriman. Cek riwayat dan **Pending Robux** di akun penerima untuk tahu apakah saldo sudah bisa dipakai. Kalau hasilnya `unknown`, cek riwayat Roblox sebelum kirim lagi.

## License

Source code and documentation are available under the [MIT License](LICENSE), copyright © 2026 Theo. Keep the copyright and permission notices when redistributing copies or substantial portions of the project.

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
