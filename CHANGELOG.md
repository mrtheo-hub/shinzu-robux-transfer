# Changelog

## 0.2.2-beta.4

- Save Roblox transfer diagnostics as optional `failure_reason` and `error_message` fields. Status lookups and replays return the saved details, including after a restart.
- Redact recognized credentials and strip control characters from error messages before saving them. Cap messages at 200 characters and omit text from verification challenges.
- Preserve upstream codes as numbers without assigning meanings to them. Existing SQLite journals upgrade automatically, and old records remain available for lookup and replay.
- Added mock coverage for sanitization, legacy journal migration, and diagnostics across restart.

## 0.2.2-beta.3

- Added `GET /v1/transfers/:key/history` for unknown transfers with a saved transfer ID. It checks the configured sender's Roblox history for an outgoing debit and accepts IDs with or without the `RXT-` prefix.
- History results distinguish a matching debit, no match, and an incomplete search. A match does not verify recipient credit. The lookup leaves the saved record untouched and never resubmits a transfer.
- Added mock coverage for pagination, unrelated history rows, search limits, upstream errors, and ineligible records. Updated the API reference and OpenAPI contract.

## 0.2.2-beta.2

- Queue transfers one at a time per gateway instance to avoid Roblox sender lock conflicts. Queued transfers report `processing` and keep their original idempotency keys.
- Record a successful HTTP response with an error message or list and no explicit refusal code as `unknown`. Check Roblox transaction history before resubmitting. The history may omit the `RXT-` prefix.
- Skip the CSRF retry when a 403 carries an explicit Roblox failure code, even if it includes a new token.
- Added mock coverage for the sender queue, ambiguous success responses, and a 403 refusal with a new token.

## 0.2.2-beta.1

- Fixed the CSRF retry so a Roblox 403 that requires approval or verification returns `action_required` without replaying the transfer request.
- Added mock tests for approval during initiation and processing. The tests also confirm that `sent` returns `recipient_credit: unverified`. Check recipient credit separately in Roblox.
- Added a Beta notice to the English and Indonesian README sections with a caution for live transfers and a reference to the MIT License disclaimer.

## 0.2.1

- Added `recipient_credit` to transfer responses and the simulator. Existing transfer statuses and SQLite records remain compatible.
- Documented the live transfer test and how to check Pending Robux before marking a transfer complete.
- Expanded installation, API, contribution, and security documentation.

## 0.2.0

- Added the browser simulator and five offline CLI scenarios.
- Added read-only sender session and recipient lookup endpoints and a sender check command.
- Expanded setup, API examples, operating instructions, contribution guidance, and security reporting.

## 0.1.0

- Added a loopback API for transfer by username, with one sender account and a SQLite transfer journal.
- Added persistent idempotency and separate outcomes for verification, approval, and uncertain submissions.
