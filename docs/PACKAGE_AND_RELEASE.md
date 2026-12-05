# Packaging and Release Runbook

Use Node 24. Install dependencies, hydrate the Git LFS assets, and install the
Chromium build used by the smoke test.

```powershell
npm ci --ignore-scripts
git lfs pull
npx playwright install chromium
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

CI uploads temporary artifacts for non-tag builds. Only a matching `v*` tag with all gates passing creates a GitHub release. Chrome Web Store publication remains a separately approved manual operation.
