const fs = require('node:fs');
const path = require('node:path');
const data = require('../docs/webstore-screenshots/source/listing-data.js');
const { validatePngDimensions } = require('./package-extension');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'docs', 'webstore-screenshots');
const promoOutput = path.join(root, 'docs', 'webstore-promotional');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const localeDir = path.join(root, '_locales');
const expectedLocales = fs.readdirSync(localeDir).filter(name => fs.statSync(path.join(localeDir, name)).isDirectory()).sort();
const actualLocales = Object.keys(data.locales).sort();
const errors = [];
let foundLfsPointer = false;

function validateMediaFile(file, width, height) {
  const name = path.basename(file);
  if (!fs.existsSync(file)) {
    errors.push(`Missing ${name}`);
    return;
  }
  try {
    validatePngDimensions(name, fs.readFileSync(file), width, height);
  } catch (error) {
    if (error.message.includes('Git LFS pointer')) foundLfsPointer = true;
    errors.push(error.message);
  }
}

if (JSON.stringify(expectedLocales) !== JSON.stringify(actualLocales)) errors.push(`Locale mismatch: extension=${expectedLocales} listing=${actualLocales}`);
if (data.version !== manifest.version) errors.push(`Version mismatch: manifest=${manifest.version} listing=${data.version}`);

for (const locale of expectedLocales) {
  const entry = data.locales[locale];
  if (!entry) continue;
  for (const field of ['shortDescription', 'detailedDescription', 'releaseNotes', 'scenes']) {
    if (!entry[field] || entry[field].length === 0) errors.push(`${locale}: missing ${field}`);
  }
  if (entry.shortDescription.length > 132) errors.push(`${locale}: shortDescription exceeds 132 characters`);
  if (entry.scenes?.length !== 5) errors.push(`${locale}: expected 5 scenes`);
  const text = JSON.stringify(entry).toLowerCase();
  if (/api key.{0,50}sync storage|api key.{0,50}synchronized storage/.test(text)) errors.push(`${locale}: obsolete synchronized API key claim`);
  if (/localhost|127\.0\.0\.1|bemhicbfgnjocjhmlijokdfgdmbfnomh/.test(text)) errors.push(`${locale}: non-public example data detected`);
}

if (process.argv.includes('--media')) {
  const expectedFiles = new Set(expectedLocales.flatMap(locale => Array.from({ length: 5 }, (_, index) => `mewmewnotification-webstore-${locale}-${index + 1}.png`)));
  const actualFiles = fs.readdirSync(output).filter(name => name.endsWith('.png') && name.startsWith('mewmewnotification-webstore-'));
  for (const file of actualFiles) if (!expectedFiles.has(file)) errors.push(`Unexpected legacy media ${file}`);
  for (const name of expectedFiles) validateMediaFile(path.join(output, name), 1280, 800);
  const promoContract = {
    'mewmewnotification-promo-small.png': [440, 280],
    'mewmewnotification-promo-marquee.png': [1400, 560]
  };
  const actualPromoFiles = fs.readdirSync(promoOutput).filter(name => name.endsWith('.png'));
  for (const file of actualPromoFiles) if (!promoContract[file]) errors.push(`Unexpected promotional media ${file}`);
  for (const [name, [width, height]] of Object.entries(promoContract)) {
    validateMediaFile(path.join(promoOutput, name), width, height);
  }
}

if (foundLfsPointer) errors.push('Run git lfs pull to download the Chrome Web Store PNG files, then rerun npm run webstore:check.');
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`Web Store assets valid: ${expectedLocales.length} locales, version ${data.version}${process.argv.includes('--media') ? `, ${expectedLocales.length * 5} screenshots, 2 promotional PNGs` : ''}`);
