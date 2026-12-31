# Contributing

Help is welcome with reproducible bug reports, tests, documentation, the simulator, and focused code changes.

## Before opening a pull request

- Search the open and closed issues and pull requests first. Add new evidence to an existing report when it covers the same problem.
- Small fixes, documentation improvements, and missing tests can go straight to a PR. Discuss new features, user-visible API or configuration changes, new dependencies, and changes to the transfer safeguards in an issue first.
- Keep one purpose per PR. Separate unrelated refactors, dependency updates, and formatting changes. For work in progress, open a draft and say what feedback would help.
- Keep discussion respectful and focus review comments on behavior, evidence, and the code.

Use the [bug report](https://github.com/mrtheo-hub/shinzu-robux-transfer/issues/new?template=bug-report.yml) or [feature request](https://github.com/mrtheo-hub/shinzu-robux-transfer/issues/new?template=feature-request.yml) template. Follow the [private disclosure process](SECURITY.md) for security reports.

## Report a reproducible bug

Include the release tag or commit SHA, whether the checkout was modified, the OS and Node.js version, and the shortest steps that reproduce the issue using synthetic data. State what you expected and what actually happened. Include a minimal fixture or a sanitized diff when the problem only appears in a local modification.

For a transfer failure, include the stage if known, the HTTP status, and the returned `status` and `reason`. State whether a transfer ID was recorded without posting the ID. Distinguish observed output from a suspected cause. For upstream errors, a synthetic response that preserves the relevant field names and types is enough.

## Develop and test locally

Use Git and Node.js 22.13 or later. Fork the repository on GitHub, then run the following with your GitHub username in place of `YOUR_GITHUB_USER`.

```sh
git clone https://github.com/YOUR_GITHUB_USER/shinzu-robux-transfer.git
cd shinzu-robux-transfer
git remote add upstream https://github.com/mrtheo-hub/shinzu-robux-transfer.git
git fetch upstream main
git switch -c fix/short-description upstream/main
npm ci
npm test
npm run try -- unknown
```

Run the simulator scenario that matches your change. Available scenarios include `sent`, `verification`, `approval`, `unknown`, and `refused`. For visual changes, run `npm run demo` and include desktop and mobile screenshots.

Use the existing mock adapter and temporary SQLite journal in tests. Keep tests deterministic and self-contained. Use synthetic credentials, usernames, transfer IDs, and upstream responses. Run transfer, session, retry, and approval checks against mocks. Keep live services, real accounts, and real Robux out of validation.

Add a regression test for bug fixes and test new behavior through its normal entry point. Where practical, show that the regression test fails before the fix and passes after it. For retry or replay changes, assert the upstream call count and persisted state as well as the response. Cover affected failure paths such as timeout, refusal, concurrent calls, or restart. List the commands you ran and report any checks you skipped or could not finish.

## Implementation boundaries

- Keep Roblox HTTP calls in [the Roblox adapter](src/roblox.js). Keep API authentication, input validation, and idempotency handling at the gateway boundary in [the server](src/server.js). Reuse the existing mock transport in [the gateway tests](tests/gateway.test.js) so regressions exercise the same path as callers.
- Keep credentials scoped to the authenticated Roblox request that needs them. Keep redirect rejection and request timeouts in place. Discuss new upstream services, hosts, permissions, or data collection before implementation. Include the destination, purpose, and fields sent.
- Preserve authentication, configured transfer limits, recipient validation, and journal protections. Describe any behavior change near those boundaries in the PR, even if the API response shape stays the same.
- Use the existing style and standard library where practical. Keep unrelated cleanup out of functional patches. Update runnable examples when configuration or usage changes.

## Verification by change type

In addition to the local checks above, include the following evidence for each affected area.

| Change | Evidence to include |
| --- | --- |
| Roblox adapter, CSRF, or retry logic | Synthetic upstream response and status, expected outcome, and exact upstream call counts. Cover the refusal or approval cases affected by the change and prove a repeated 403 cannot trigger a third attempt. |
| Idempotency, journal, or reconciliation | Replay with the same key, conflict when input changes, and restart or migration coverage when persistence changes. Assert that read-only history checks leave the record unchanged. |
| API or configuration | Request and response examples for changed success and failure paths, plus compatibility or migration notes for existing callers. |
| Simulator or demo | Scenario steps and observed result. Include a short recording for an interaction whose behavior a screenshot cannot show. Use fixture data throughout. |
| Docs-only | Check links, example paths, commands, and claims against the current tree and behavior. State which examples you verified. |

## Transfer and storage safeguards

- Reserve the idempotency key in the journal before any upstream transfer operation. Record the Roblox transfer ID before processing the transfer. Reusing a key must preserve the recorded outcome and prevent duplicate submission. Requests that reuse a key with different transfer details must be rejected.
- Preserve Roblox verification and approval checks. Review changes to retries against changed CSRF tokens, challenge or approval responses, and explicit refusals. A new CSRF token alone is insufficient evidence of retry eligibility.
- Keep ambiguous submissions in `unknown` for reconciliation. History lookup must remain read-only. A missing history match is insufficient evidence to resend.
- Keep sender acceptance, sender debit, and recipient credit distinct. `sent` records accepted submission. Confirmation of recipient credit requires separate evidence.
- Keep journal migrations safe for existing databases and verify that old records remain readable. Describe any effect on restart, existing data, rollback, or callers using earlier versions.

## API, dependencies, and shared data

- Preserve existing API, configuration, and journal behavior where possible. Describe intentional incompatibilities, who is affected, and how to migrate. Update [README](README.md) and [OpenAPI](openapi.yaml) when the public contract changes.
- Justify new dependencies, describe which existing options you considered, check license compatibility, and include matching lockfile updates. Keep unrelated dependency and lockfile changes separate.
- Before submitting, inspect the entire diff and any attachments. Keep cookies, API keys, `.env` files, database files, real account or transfer data, and raw upstream bodies out of commits, issues, PRs, test fixtures, and AI prompts. Use the [security policy](SECURITY.md) for private reporting and credential exposure.

## AI-assisted contributions

AI assistance is welcome. Every PR must state whether AI was used. Write `None` if it was not used. Otherwise name the tool and identify what it helped with, including any generated or edited code, tests, or documentation.

The contributor is responsible for understanding, reviewing, and verifying the entire change. Report only checks you ran and results you observed. Be ready to explain the implementation and its test coverage during review.

Example disclosure for a PR that used AI

> Codex helped draft the retry tests and edit the README. I checked the fixture against the adapter and ran the focused tests, the full suite, and the mock simulator.

Use your own account to review feedback and explain implementation decisions. Submit each contribution on its own merits. Duplicate proposals and bulk submissions without a project-specific repro or rationale may be closed.

## Review and merge

- Fill in the PR template. Summarize the problem, behavior change, related issue, test evidence, AI use, and any impact on callers or transfer safety.
- Keep the PR in draft if its scope, implementation, or validation is incomplete. Explain remaining work and any unrelated CI failures to the reviewer.
- Merge readiness requires passing relevant CI, maintainer approval, and resolution of blocking review feedback. Maintainers may request revisions for missing disclosures, missing regression evidence, unsupported claims, or scope that is too broad to review.
- Make follow-up fixes on the same PR branch and describe what changed when requesting another review. If new commits change transfer behavior, rerun the affected checks and request review of the updated diff.
- Reviewers should be able to reproduce the change from the PR alone. If a reviewer cannot reproduce a claim, provide a smaller fixture or mark the claim as unverified. Keep a PR in draft while a change has unresolved safety or compatibility questions.
- Submit only material you have the right to contribute. Identify any third-party source and retain required notices. Contributions are licensed under the project's [MIT License](LICENSE).
