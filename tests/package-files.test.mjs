import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('every local module and helper script reachable from main.js is shipped by electron-builder', () => {
  const shipped = new Set(require('../package.json').build.files);
  const visited = new Set();

  const visit = (file) => {
    if (visited.has(file)) return;
    visited.add(file);
    const source = read(file);
    for (const match of source.matchAll(/require\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)) {
      const target = `${match[1]}.js`;
      assert.ok(
        shipped.has(target),
        `${target} 被 ${file} 引用，但不在 package.json 的 build.files 里`
      );
      visit(target);
    }
    // 运行时才读取的辅助脚本（PowerShell 等）不是 require 来的，单独核对
    for (const match of source.matchAll(/__dirname,\s*'scripts',\s*'([^']+\.ps1)'/g)) {
      const target = `scripts/${match[1]}`;
      assert.ok(
        shipped.has(target),
        `${target} 被 ${file} 读取，但不在 package.json 的 build.files 里`
      );
    }
  };

  visit('main.js');
  assert.ok(visited.size > 5, `checked ${visited.size} modules`);
});
