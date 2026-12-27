# Contributing

Use Node.js 22.13 or newer. Run `npm ci` and `npm test` after cloning. Use `npm run try -- unknown` to exercise the HTTP API with a simulated lost response. Run `npm run demo` and open the printed loopback URL to review browser changes.

Use synthetic identities, responses, and transfer IDs in tests and issues. Add a regression test for changes to transfer submission, authentication, or outcome handling. An unknown result must never trigger another submission for the same transfer key.

Open a pull request with the behavior changed, the tests run, and any API contract changes. Keep the README and `llms-full.txt` in sync. The project uses the MIT license.
