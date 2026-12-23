import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
test('release version, lockfile, release notes and optional tag agree', () => {
  const { version } = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(read('CHANGELOG.md').match(/^## v([0-9.]+)/m)?.[1], version);
  if (process.env.GITHUB_REF_TYPE === 'tag')
    assert.equal(process.env.GITHUB_REF_NAME, 'v' + version);
});
test('README and build guide link to local files that exist', () => {
  for (const file of ['README.md', 'docs/build.md']) {
    for (const match of read(file).matchAll(/\]\(([^)]+)\)|src="([^"]+)"/g)) {
      const target = (match[1] || match[2]).split('#')[0];
      if (!target || /^[a-z]+:/i.test(target)) continue;
      assert.ok(existsSync(new URL(target, new URL(file, root))), file + ' → ' + target);
    }
  }
});
