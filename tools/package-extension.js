const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');

const root = path.resolve(__dirname, '..');
const allowlist = require('./package-allowlist.json');
const zipTime = 0x00210000; // DOS timestamp for 1980-01-01 00:00:00
const iconContract = new Map([
  ['icons/icon16.png', 16],
  ['icons/icon32.png', 32],
  ['icons/icon48.png', 48],
  ['icons/icon128.png', 128]
]);
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const lfsPointerPrefix = 'version https://git-lfs.github.com/spec/v1';

function validateEntries(entries) {
  const expected = new Set(allowlist.files);
  const actual = new Set(entries);
  const unexpected = entries.filter(entry => !expected.has(entry));
  const missing = allowlist.files.filter(entry => !actual.has(entry));
  if (unexpected.length || missing.length || actual.size !== entries.length) {
    throw new Error(`Package allowlist mismatch. Unexpected=${unexpected.join(',')} Missing=${missing.join(',')} Duplicate entries=${entries.length - actual.size}`);
  }
}

function validatePngDimensions(entry, content, expectedWidth, expectedHeight) {
  if (!Buffer.isBuffer(content)) throw new TypeError(`Invalid PNG ${entry}: expected a Buffer`);
  if (content.subarray(0, lfsPointerPrefix.length).toString('utf8') === lfsPointerPrefix) {
    throw new Error(`${entry}: Git LFS pointer found in place of PNG data`);
  }
  if (content.length < 24 || !content.subarray(0, pngSignature.length).equals(pngSignature)) {
    throw new Error(`Invalid PNG ${entry}: PNG signature not found`);
  }
  if (content.subarray(12, 16).toString('ascii') !== 'IHDR') {
    throw new Error(`Invalid PNG ${entry}: IHDR chunk not found`);
  }

  const width = content.readUInt32BE(16);
  const height = content.readUInt32BE(20);
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(`Invalid PNG ${entry}: expected ${expectedWidth}x${expectedHeight}, got ${width}x${height}`);
  }
}

function validateIconBuffer(entry, content, expectedSize = iconContract.get(entry)) {
  validatePngDimensions(entry, content, expectedSize, expectedSize);
}

function validateArchiveIcons(archive) {
  for (const [entry, expectedSize] of iconContract) {
    const archiveEntry = archive.getEntry(entry);
    if (!archiveEntry || archiveEntry.isDirectory) throw new Error(`Invalid package icon ${entry}: missing from package`);
    validateIconBuffer(entry, archiveEntry.getData(), expectedSize);
  }
}

function main() {
  const outputArg = process.argv.find(arg => arg.startsWith('--output='));
  const output = path.resolve(root, outputArg ? outputArg.slice(9) : 'dist/mewmew-notification-extension.zip');
  const validateOnly = process.argv.includes('--validate-only');

  if (!validateOnly) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const zip = new AdmZip();
    for (const entry of [...allowlist.files].sort()) {
      const absolute = path.join(root, entry);
      if (!fs.lstatSync(absolute).isFile() || fs.realpathSync(absolute) !== path.join(fs.realpathSync(root), entry)) {
        throw new Error(`Package entry must be a regular file inside the checkout: ${entry}`);
      }
      const content = fs.readFileSync(absolute);
      if (iconContract.has(entry)) validateIconBuffer(entry, content);
      zip.addFile(entry, content, '', 0o100644 << 16);
      zip.getEntry(entry).header.timeval = zipTime;
    }
    zip.writeZip(output);
  }

  if (!fs.existsSync(output)) throw new Error(`Package not found: ${output}`);
  const archive = new AdmZip(output);
  validateEntries(archive.getEntries().map(entry => entry.entryName));
  validateArchiveIcons(archive);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(output)).digest('hex');
  const checksum = `${digest}  ${path.basename(output)}\n`;
  if (validateOnly) {
    if (fs.readFileSync(`${output}.sha256`, 'utf8') !== checksum) {
      throw new Error(`Package checksum mismatch: ${output}`);
    }
  } else {
    fs.writeFileSync(`${output}.sha256`, checksum, 'utf8');
  }
  process.stdout.write(`${JSON.stringify({ output, entries: allowlist.files.length, sha256: digest })}\n`);
}

if (require.main === module) main();

module.exports = {
  validateArchiveIcons,
  validateIconBuffer,
  validatePngDimensions
};
