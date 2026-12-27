# Shinzu Robux Transfer

Self-hosted API that resolves a Roblox username and submits a Robux transfer from one eligible Roblox Plus account. It saves each result in SQLite so the caller can repeat an HTTP request without submitting the same transfer twice.

[Open the browser simulator](https://mrtheo-hub.github.io/shinzu-robux-transfer/) · [Quick start](#quick-start) · [API reference](#api-reference) · [Bahasa Indonesia](#bahasa-indonesia)

The simulator runs entirely in your browser. Try a successful transfer, a verification prompt, a parental approval request, a refusal, or a lost response. Submit the same key again to see the saved result. [Simulator source](demo/).

This project uses undocumented Roblox web endpoints and may need updates when Roblox changes them. Use it for permitted transfers from your own account. Roblox applies eligibility, account limits, and approval requirements. See [Roblox Support](https://en.help.roblox.com/hc/en-us/articles/48510707796756-Sending-and-Receiving-Robux) and the [Roblox Terms of Use](https://en.help.roblox.com/hc/en-us/articles/115004647846-Roblox-Terms-of-Use).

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

| Method | Route | Response |
| --- | --- | --- |
| GET | `/v1/health` | `200 {"ok":true}` for local process health |
| GET | `/v1/sender` | Session status, matching account ID and username if available, and local transfer cap |
| GET | `/v1/recipients/:username` | Canonical `username`, numeric `id`, and `display_name` |
| POST | `/v1/transfers` | Transfer record. Requires `Content-Type: application/json`, `Idempotency-Key`, and JSON `username` and `robux` |
| GET | `/v1/transfers/:key` | Transfer record by the original idempotency key |

### Submit and check a transfer

Use the same key for every submission attempt of one logical transfer. A key contains 8–100 letters, digits, underscores, or hyphens. `robux` must be a positive integer within the configured cap and the username must be the Roblox username.

```sh
curl http://127.0.0.1:8788/v1/transfers \
  -H "Authorization: Bearer ${API_KEY}" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: example-transfer-01' \
  -d '{"username":"Example_User","robux":25}'
```

A new record returns HTTP 201. A lookup or replay returns HTTP 200 for a saved result or 202 while the original request is in progress. Always read `status` before treating a transfer as sent.

```json
{
  "id": "example-transfer-01",
  "username": "example_user",
  "robux": 25,
  "status": "sent",
  "reason": null,
  "transfer_id": "RXT-example",
  "created_at": "2026-12-27T12:00:00.000Z"
}
```

| Status | How to handle it |
| --- | --- |
| `processing` | Poll with the original key. |
| `sent` | Roblox accepted the transfer. |
| `action_required` | Check Roblox for verification, parental approval, or another requested action. |
| `failed` | The request failed before submission or Roblox refused it. Check `reason`. |
| `unknown` | Reconcile the transfer in Roblox transaction history before sending again. Use `transfer_id` when present. |

Transfer details use `transfer_id: null` until Roblox returns a transfer request ID. The service stores the ID before asking Roblox to send. An interrupted operation remains `unknown` until the operator checks what happened in Roblox.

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
// Use result.status to decide whether to confirm, poll, or ask an operator to review.
```

See [llms-full.txt](llms-full.txt) for the plain-text integration contract and a Python example.

## Operations

- Keep the gateway on loopback and the API key in a trusted backend. A caller with the key can spend the configured account's Robux.
- Preserve `data/transfers.sqlite` across restarts and upgrades. Use SQLite-aware backups, or stop the app before copying its data. Restoring an old backup can remove keys for transfers Roblox already processed.
- If the caller times out, look up the original key. Reusing it is safe. Creating a new key can create a second transfer.
- On `sender_session_mismatch`, check the account ID and update the local session if needed. Restart the gateway after configuration changes.

## FAQ

**Can I run the demo without a Roblox account?** Yes. The browser simulator and `npm run try` use simulated responses.

**Does `session_valid` mean I can send?** It means the configured session matches the expected sender. Roblox decides eligibility, available balance, limits, and approval when you submit.

**What if the gateway returns `unknown`?** Check the sender's Roblox transaction history and confirm where the Robux went before you send again. The API does not retry a submission with an uncertain result.

## Bahasa Indonesia

Mau coba alurnya dulu? Buka [simulator](https://mrtheo-hub.github.io/shinzu-robux-transfer/) atau jalankan `npm run try -- verification`. Keduanya memakai data simulasi dan tidak butuh akun.

Untuk transfer sungguhan, isi `.env`, jalankan `npm start`, lalu cek akun dengan `npm run check:sender`. Cek username penerima sebelum kirim. Simpan satu `Idempotency-Key` per transfer. Kalau hasilnya `unknown`, cek riwayat Roblox sebelum kirim lagi.

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT License](LICENSE)
