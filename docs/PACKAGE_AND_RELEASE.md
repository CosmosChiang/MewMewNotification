# Packaging and Release Runbook

Use Node.js 26 LTS as specified in `.nvmrc`. Install dependencies, hydrate the Git LFS assets, and install the
Chromium build used by the smoke test.

```powershell
npm ci --ignore-scripts
git lfs pull
npx playwright install --no-shell chromium
npm run quality
npm run workflow:check
npm run test:integration -- --silent
npm run openspec:check
npm run audit:high
npm run webstore:check
npm run package
npm run package:validate
npm run test:smoke
```

The ZIP and checksum are written to `dist/mewmew-notification-extension.zip` and `.sha256`. Verify a prospective tag with:

```powershell
$env:RELEASE_TAG = 'v1.5.5'
npm run version:check
```

CI retains the ZIP and checksum for 30 days. On pushes and manual runs, CI also generates a build provenance attestation. A matching `v*` tag triggers a GitHub release after CI verifies the version, checksum, and attestation. Chrome Web Store publication remains a separately approved manual operation.
