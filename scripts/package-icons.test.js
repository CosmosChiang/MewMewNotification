const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { validateIconBuffer } = require('../tools/package-extension');

const root = path.resolve(__dirname, '..');
const iconContract = [
  ['icons/icon16.png', 16],
  ['icons/icon32.png', 32],
  ['icons/icon48.png', 48],
  ['icons/icon128.png', 128]
];

describe('extension package icons', () => {
  test.each(iconContract)('%s is a real PNG with the declared dimensions', (entry, size) => {
    const content = fs.readFileSync(path.join(root, entry));
    expect(() => validateIconBuffer(entry, content, size)).not.toThrow();
  });

  test('rejects a Git LFS pointer in place of an icon', () => {
    const pointer = Buffer.from([
      'version https://git-lfs.github.com/spec/v1',
      `oid sha256:${'0'.repeat(64)}`,
      'size 3398',
      ''
    ].join('\n'));

    expect(() => validateIconBuffer('icons/icon16.png', pointer, 16))
      .toThrow(/Git LFS pointer/);
  });
});

test('packages the same ZIP in different local time zones', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mewmew-package-test-'));
  const packager = path.join(root, 'tools/package-extension.js');
  try {
    const results = ['UTC', 'Asia/Taipei', 'America/Los_Angeles'].map((timeZone, index) => {
      const output = path.join(temp, `extension-${index}.zip`);
      const result = execFileSync(process.execPath, [packager, `--output=${output}`], {
        env: { ...process.env, TZ: timeZone },
        encoding: 'utf8'
      });
      return JSON.parse(result).sha256;
    });
    expect(new Set(results).size).toBe(1);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
