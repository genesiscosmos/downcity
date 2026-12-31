/** 检查共享类型与应用覆盖表使用同一份公共键；不对任意应用字符串假设静态类型安全。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { color_keys, verify_overrides } from '../scripts/verify-theme-colors.mjs';

test('Surface 可以为空或仅覆盖一个 Theme 键，不得引入新的公共键', () => {
  verify_overrides('[data-surface="tools"] {}');
  verify_overrides('[data-surface="tools"] { --divider: red; }');
  assert.throws(() => verify_overrides('[data-surface="tools"] { --divder: red; }'), /--divder/);
  assert.throws(() => verify_overrides('[data-surface="tools"] { --surface-object-background: red; }'), /Unknown Theme/);
  verify_overrides('[data-surface="example"] { --_local: blue; --fill: var(--_local); }');
});

test('作用域入口不重置 Theme，按下、焦点和持续选择可单独指定', () => {
  const css = readFileSync(new URL('../src/themes/colors.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\[data-surface/);
  for (const key of ['--selected-fill', '--fill-pressed', '--fill-focus', '--action-pressed']) {
    assert.ok(color_keys.includes(key));
    assert.match(css, new RegExp(`${key}: var\\(--theme-`));
  }
});

test('具名 Surface 配色只由显式导入的 surfaces.css 提供，SDK 默认入口保持独立', () => {
  const root = new URL('../src/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const preset = new URL('themes/downcity-surfaces.css', root);
  assert.equal(manifest.exports['./surfaces.css'], './src/themes/downcity-surfaces.css');
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.(css|tsx?)$/.test(file)) continue;
    const source = readFileSync(new URL(file, root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    if (new URL(file, root).href === preset.href) {
      const roles = new Set(source.matchAll(/\[data-surface=["']([^"']+)["']\]/g).map(match => match[1]));
      assert.deepEqual(roles, new Set(['bar', 'main', 'floating', 'inset', 'panel']));
      continue;
    }
    assert.doesNotMatch(source, /["'][^"'\n]*(?:downcity-|\/)surfaces\.css["']/, file);
    assert.doesNotMatch(source, /\[data-surface\s*[~|^$*]?=|\bdata-surface\s*=\s*["']/, file);
  }
});
