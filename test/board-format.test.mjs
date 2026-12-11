// 格式转换：示例文件往返不变（preview 除外）；格式不对、JSON 坏了、有读不了的元素时拒绝并写明原因。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { boardText, parseBoardText } from '../plugin/lib/board-format.mjs';
import { SAMPLE } from './support/mock-coda.mjs';

const sample = await readFile(SAMPLE, 'utf8');
const roundTrip = (text) => {
  const { documents, url } = parseBoardText(text);
  return boardText(documents, url);
};

test('示例文件 → db 文档：board/meta 按文件顺序，每个元素一个文档（不带 id）', () => {
  const { documents } = parseBoardText(sample);
  const items = JSON.parse(sample).items;
  assert.deepEqual(documents.get('board/meta'), { v: 1, title: 'Coda Artifacts 示例白板', order: items.map((item) => item.id) });
  assert.deepEqual(documents.get('board/inks'), { colors: {} });
  const { id, ...stored } = items.find((item) => item.type === 'shape');
  assert.deepEqual(documents.get(`elements/${id}`), stored);
});

test('示例文件往返：内容逐字节一致', () => {
  assert.equal(roundTrip(sample), sample);
});

test('带 preview 和 url 的文件往返：去掉 preview，其余一致', () => {
  const file = JSON.parse(sample);
  const withExtras = { ...file, url: 'https://example.com/board', preview: 'data:image/png;base64,iVBORw0KGgo=' };
  const written = JSON.parse(roundTrip(JSON.stringify(withExtras)));
  assert.equal('preview' in written, false);
  const { preview: _preview, ...expected } = withExtras;
  assert.deepEqual(written, expected);
});

test('改了元素和顺序后生成的文件：大纲重算，元素按 board/meta 的顺序', () => {
  const { documents, url } = parseBoardText(sample);
  documents.set('elements/e4', { ...documents.get('elements/e4'), text: '缓冲层（改）' });
  const meta = documents.get('board/meta');
  documents.set('board/meta', { ...meta, order: [...meta.order.slice(1), meta.order[0]] });
  const written = JSON.parse(boardText(documents, url));
  assert.deepEqual(written.items.map((item) => item.id), [...meta.order.slice(1), meta.order[0]]);
  assert.equal(written.items.find((item) => item.id === 'e4').text, '缓冲层（改）');
  assert.match(written.outline, /缓冲层（改）/);
});

test('拒绝载入：JSON 坏了、format 或 version 不对、items 不是数组、有读不了的元素，错误码 bad_file', () => {
  const file = JSON.parse(sample);
  const cases = [
    [sample.slice(0, 100), /不是合法的 JSON/],
    ['[]', /不是 JSON 对象/],
    [JSON.stringify({ ...file, format: 'open-artifact-whiteboard' }), /format 应为 "open-artifacts-whiteboard"/],
    [JSON.stringify({ ...file, version: 2 }), /只认 version 1/],
    [JSON.stringify({ ...file, items: {} }), /items 应为数组/],
    [JSON.stringify({ ...file, items: [...file.items, { id: 'x1', type: 'no-such-type' }] }), /有元素读不了.*x1/],
    [JSON.stringify({ ...file, items: [...file.items, file.items[0]] }), /有元素读不了.*e1/],
  ];
  for (const [text, message] of cases) assert.throws(() => parseBoardText(text), (error) => error.code === 'bad_file' && message.test(error.message), message.source);
});
