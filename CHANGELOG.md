# Changelog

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
