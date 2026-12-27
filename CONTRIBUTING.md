# Contributing

Issues and pull requests are welcome. Use a [bug report](https://github.com/mrtheo-hub/shinzu-robux-transfer/issues/new?template=bug-report.yml) for a reproducible problem, or open a [feature request](https://github.com/mrtheo-hub/shinzu-robux-transfer/issues/new?template=feature-request.yml) to describe an integration need. Use [private reporting](SECURITY.md) for security issues.

## Local setup

Fork the repository, clone your fork, and create a branch from `main`. Use Node.js 22.13 or later.

```sh
npm ci
npm test
npm run try -- unknown
npm run demo
```

`npm test` covers the HTTP API, Roblox adapter, and persistent replay. `npm run try` starts a temporary local gateway with simulated upstream responses. Try `sent`, `verification`, `approval`, `unknown`, and `refused`. Open the URL printed by `npm run demo` for browser changes. These checks require no Roblox account, credentials, or Robux.

## Pull request checklist

- Keep changes focused and describe the user-facing behavior in the PR.
- Include the commands you ran and the results. Add a regression test for a change to authentication, transfer submission, or outcome handling.
- Include a desktop and mobile screenshot for a visual change.
- Use synthetic users, transfer IDs, and responses in tests, screenshots, and issue reports.
- Update the README, OpenAPI contract, and integration guide when an API response changes.

The journal must reserve the key before an upstream operation and record a transfer ID before submission. Replays must not resubmit sent, pending, or unknown transfers. Treat an upstream success as submission evidence and handle recipient credit separately.

Contributions are licensed under the project's [MIT License](LICENSE).
