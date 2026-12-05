const fs = require('node:fs');
const path = require('node:path');
const data = require('../docs/webstore-screenshots/source/listing-data.js');

const sections = [`# Chrome Web Store Listing ${data.version}`, '', '> Edit the source and run `npm run webstore:copy` to regenerate this file. [Listing source](webstore-screenshots/source/listing-data.js)', ''];
for (const [locale, entry] of Object.entries(data.locales)) {
  sections.push(`## ${entry.name} (${locale})`, '', '### Short description', '', entry.shortDescription, '', '### Detailed description', '', entry.detailedDescription.join('\n'), '', '### Release notes', '', entry.releaseNotes, '', '### Screenshot captions', '');
  entry.scenes.forEach((scene, index) => sections.push(`${index + 1}. ${scene.caption}`));
  sections.push('');
}
const output = path.resolve(__dirname, '..', 'docs', 'webstore-listing.md');
const content = `${sections.join('\n').trimEnd()}\n`;
if (process.argv.includes('--check')) {
  if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8').replace(/\r\n/g, '\n') !== content) {
    throw new Error('Web Store listing copy is out of date. Run npm run webstore:copy.');
  }
  console.log('Web Store listing copy matches its source');
} else {
  fs.writeFileSync(output, content);
  console.log('Generated docs/webstore-listing.md');
}
