const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const AdmZip = require('adm-zip');

(async () => {
  const root = path.resolve(__dirname, '..');
  const zipPath = path.join(root, 'dist', 'mewmew-notification-extension.zip');
  if (!fs.existsSync(zipPath)) throw new Error('Run npm run package before the Chromium smoke test');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mewmew-smoke-'));
  const extensionPath = path.join(temp, 'extension');
  const profilePath = path.join(temp, 'profile');
  let context;
  try {
    fs.mkdirSync(extensionPath);
    new AdmZip(zipPath).extractAllTo(extensionPath, true);
    context = await chromium.launchPersistentContext(profilePath, {
      headless: true,
      channel: 'chromium',
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`]
    });
    let worker = context.serviceWorkers()[0];
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extensionId = new URL(worker.url()).host;
    const pageErrors = [];
    context.on('page', page => page.on('pageerror', error => pageErrors.push(error)));
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await options.waitForSelector('#checkInterval option[value="15"]:checked', { state: 'attached' });
    const acknowledgement = options.locator('#privacyNoticeAcknowledged');
    if (await acknowledgement.isChecked()) throw new Error('New installs require privacy acknowledgement');
    await acknowledgement.check();
    await options.waitForSelector('#privacyNoticeAcknowledged:checked:disabled');
    await options.reload();
    await options.waitForSelector('#privacyNoticeAcknowledged:checked:disabled');
    await options.locator('#notificationsTab').click();
    await options.waitForSelector('#notifications:not([hidden])');
    await options.locator('#aboutTab').click();
    const diagnostics = options.locator('#diagnosticsEnabled');
    await diagnostics.waitFor({ state: 'visible' });
    if (await diagnostics.isChecked()) throw new Error('Diagnostics must start disabled');
    await diagnostics.check();
    await options.waitForSelector('#diagnosticsEnabled:checked:not(:disabled)');
    await options.evaluate(() => chrome.runtime.sendMessage({ action: 'forceRefreshNotifications' }));
    const downloadPromise = options.waitForEvent('download');
    await options.locator('#exportDiagnosticsBtn').click();
    const download = await downloadPromise;
    const snapshot = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    if (snapshot.schemaVersion !== 1 || !snapshot.diagnostics.enabled || snapshot.events.length !== 1) {
      throw new Error('Packaged diagnostics did not export the expected event');
    }
    await diagnostics.uncheck();
    await options.waitForSelector('#diagnosticsEnabled:not(:checked):not(:disabled)');
    const afterOptOut = await options.evaluate(() => chrome.runtime.sendMessage({ action: 'getDiagnostics' }));
    if (!afterOptOut.success || afterOptOut.diagnostics.diagnostics.enabled || afterOptOut.diagnostics.events.length) {
      throw new Error('Turning off diagnostics did not clear retained events');
    }
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.waitForSelector('#loadingIndicator', { state: 'hidden' });
    await popup.locator('#inboxReadTab').click();
    await popup.waitForSelector('#inboxReadTab[aria-selected="true"]');
    const { manifest, cache } = await popup.evaluate(async () => ({
      manifest: chrome.runtime.getManifest(),
      cache: await chrome.runtime.sendMessage({ action: 'getCachedNotifications' })
    }));
    if (!Array.isArray(cache?.notifications)) throw new Error('Background notification cache did not respond');
    if (!manifest.optional_host_permissions?.includes('https://*/*')) throw new Error('Optional Redmine host permission is missing');
    if (pageErrors.length) throw new AggregateError(pageErrors, 'Extension pages raised errors');
    process.stdout.write(`Chromium smoke OK: ${extensionId}; tabs, background messages, and permissions validated\n`);
  } finally {
    try {
      await context?.close();
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
