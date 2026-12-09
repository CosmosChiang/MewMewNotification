# Release and Supply-Chain Security

## Baseline and remediation

Before dependency cleanup, the repository had 127 tests and package metadata reported 437 production dependency entries. The audit contained 14 findings: 10 low, 2 moderate, 2 high, and 0 critical. The extension itself uses no npm runtime package.

The restored toolchain has zero production dependencies and only direct development tools for Jest, coverage instrumentation, ESLint, locale/workflow validation, packaging, OpenSpec, and Playwright. The blocking `npm run audit:high` gate reports zero high or critical findings. Moderate development-tool findings are visible in the audit output and do not enter the extension ZIP.

## Required gates

CI uses the Node.js 26 LTS version specified in `.nvmrc` for lint, locale parity, workflow policy, controller-instrumented unit coverage, audit, strict OpenSpec validation, and fake Redmine integration tests. It also validates the Chrome Web Store materials after fetching their Git LFS files. CI checks the extension version, builds one ZIP from the explicit allowlist, verifies its checksum, and runs the Chromium smoke test against that ZIP before upload and attestation.

All workflow Actions are pinned to full commit SHAs. Dependabot proposes npm and GitHub Actions updates weekly. Top-level workflow permission is read-only; release write and attestation permissions are scoped to their jobs.

## Artifact identity

`tools/package-extension.js` is the only packaging implementation. The PowerShell helper delegates to it. `tools/package-allowlist.json` lists the exact archive entries, including each locale's messages file. Add a new runtime file to the list when the extension needs it in the packaged ZIP.

Release tags must equal `v<manifest version>`, and `package.json` must have the same version. Each ZIP receives a SHA-256 checksum and GitHub build-provenance attestation before the release job publishes it.

## Temporary security exception schema

No exception is currently active. If a blocking finding cannot be immediately remediated, a reviewed exception record must contain:

- owner and approval date;
- exact dependency/advisory or workflow scope;
- rationale and user impact;
- compensating controls and verification evidence;
- expiry date no more than 30 days away;
- removal issue and status.

Expired or incomplete exceptions never bypass CI. Exceptions must not permit runtime dependencies or secrets in the extension package.
