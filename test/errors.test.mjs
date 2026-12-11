// 错误码一张表（plugin/lib/errors.mjs）：模块里抛出的错误码、文件状态的 problem 码都在表里；视图取的是同一张表；
// docs/module-api.md 第 4 节列出了表里的每个码。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { ERRORS } from '../plugin/lib/errors.mjs';
import * as view from '../plugin/view/host/errors.mjs';

const LIB = new URL('../plugin/lib/', import.meta.url);
const source = async () => (await Promise.all((await readdir(LIB)).filter((name) => name.endsWith('.mjs')).map((name) => readFile(new URL(name, LIB), 'utf8')))).join('\n');

test('模块里抛出的错误码（BufferError、coda.error）和文件状态的 problem 码都在表里', async () => {
  const text = await source();
  const thrown = [...text.matchAll(/new BufferError\('([a-z_]+)'/g), ...text.matchAll(/coda\.error\('([a-z_]+)'/g)].map(([, code]) => code);
  const problems = [...text.matchAll(/(?:setProblem\(\{ code: |problemOf\([a-z]+, )'([a-z_]+)'/g), ...text.matchAll(/return \{ code: '([a-z_]+)', message/g)].map(([, code]) => code);
  assert.ok(thrown.length > 20 && problems.length > 3, '扫到了错误码');
  for (const code of new Set(thrown)) assert.ok(ERRORS[code], `表里没有 ${code}`);
  for (const code of new Set(problems)) assert.equal(ERRORS[code]?.problem, true, `${code} 应标为 problem`);
});

test('表的每一项：有说明；视图取的是同一张表', () => {
  for (const [code, entry] of Object.entries(ERRORS)) {
    assert.ok(entry.meaning, `${code} 没有说明`);
    assert.ok(entry.http === null || Number.isInteger(entry.http), `${code} 的 http`);
  }
  assert.equal(view.ERRORS, ERRORS);
  assert.equal(new view.ArtifactError('conflict', 'x', [{ path: 'a' }]).paths.length, 1);
});

test('docs/module-api.md 第 4 节列出表里的每个码', async () => {
  const doc = await readFile(new URL('../docs/module-api.md', import.meta.url), 'utf8');
  const start = doc.indexOf('## 4. 错误');
  const section = doc.slice(start, doc.indexOf('\n## ', start + 1));
  for (const code of Object.keys(ERRORS)) assert.match(section, new RegExp(`\\| \`${code}\` \\|`), `第 4 节没有 ${code}`);
});
