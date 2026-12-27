# Security policy

## Supported releases

Security fixes are considered for the latest published release. Check the [release page](https://github.com/mrtheo-hub/shinzu-robux-transfer/releases/latest) and reproduce the issue there if you can do so with synthetic data.

## Report privately

Use [GitHub private vulnerability reporting](https://github.com/mrtheo-hub/shinzu-robux-transfer/security/advisories/new). Include the affected version or commit, OS and Node.js version, impact, and a minimal reproduction with synthetic credentials and accounts. Include the expected and observed behavior and any suggested remediation.

Keep session cookies, API keys, user information, and journal data out of the report. Use GitHub issues for ordinary bugs. For a vulnerability in Roblox itself, use Roblox's reporting channels.

## Deployment

- Run the live API on loopback with trusted server-side callers. A bearer key grants the ability to spend the configured account's Robux up to local and Roblox limits. Keep it out of browser code, public proxies, screenshots, and logs.
- Keep the raw Roblox session in local service configuration, protected like an account password. The client checks that it belongs to the expected numeric sender ID.
- The SQLite journal contains usernames, amounts, and transfer IDs. Restrict its files and backups to the service operator. Preserve it across restarts and use SQLite-aware backups.
- Verification and parental approval go through Roblox. An unknown submission needs reconciliation in Roblox before any new transfer. The recorded submission status does not prove spendable credit.

## If credentials are exposed

1. Stop the gateway if the exposed key could still authorize transfers.
2. Invalidate the affected Roblox session in Roblox, rotate the gateway API key, and update trusted callers.
3. Review sender transactions, reconcile pending and unknown records, then restart with the existing journal.
4. Keep the exposed values out of diagnostics and Git history.
