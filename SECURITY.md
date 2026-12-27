# Security

Report vulnerabilities through [GitHub private vulnerability reporting](https://github.com/mrtheo-hub/shinzu-robux-transfer/security/advisories/new). Include affected versions, impact, and reproduction steps with synthetic data.

Run the live service on loopback and allow only trusted local callers. Keep the Roblox session cookie and API key in local configuration. The transfer journal contains usernames, amounts, and transfer IDs. Protect its backups and keep it across restarts.

If a session cookie is exposed, invalidate that session on Roblox and check recent transactions. Replace an exposed API key and update every caller. Keep leaked values out of bug reports and Git history.

Resolve verification and parental approval in Roblox. Check transaction history before repeating an action with an uncertain outcome.
