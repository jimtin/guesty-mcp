# Phase one action coverage and test gate
Only role is James via local Codex. No anonymous, remote or admin workflow.
| Action | Stdio E2E | Integration/unit |
|---|---|---|
| Start, enumerate tools, and diagnose credentials | Protocol initialize/list/status | Live entrypoint with no cached token fails closed |
| Property and settings lookup | Fixture tools/call | Account and exact property identity; no address/access details returned |
| Reservations and report | Fixture tools/call | Check-in vs stay overlap, no authorization by query alone, paging, duplicate and count handling, amount coverage, currency separation |
| Availability/calendar rates | Fixture tools/call | Inclusive dates, exact property, multi-unit allotment, gaps, no status guesses |
| Inbox listing and messages | Fixture tools/call | Prove account/listing link before posts read; scope and redact posts; ignore log posts |
| Local reply draft | Fixture tools/call | No persistence, transmission, confirmation claim or operational instructions from raw text |
| Prohibited actions | No tools registered | Denied inputs, GET-only, no OAuth transport |
| Failures and privacy | Sanitized tool results | 401/403/429/5xx, expiry, oversize, malformed shape, no unknown tenant output |

Canonical gate: pinned cached Node 24 container, read-only repo, no network, disposable test fixtures, native syntax checks/coverage and stdio subprocess tests. No frontend or browser. Zero Node/npm dependencies; test source and fixtures with the locally pinned Gitleaks container. Image CVE scanning may need a separate freshly provisioned offline scanner DB; report if unavailable. Only the owner’s unexpired preexisting cache can authorize live reads; test with synthetic credentials and explicitly report if no current live auth.
