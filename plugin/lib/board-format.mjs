// .board.json（OA 白板单文件格式）与编辑器的 db 文档互转，解析、规整、拆分、组合、生成都用 OA 自己的函数（lib/oa/board-core.mjs）：
//   文件 → parseBoardFile（规整元素，去掉作者字段）→ decomposeBoard → Map(路径 → 文档)：board/meta、elements/<id>、board/inks
//   文档 → composeBoard（按 board/meta 的顺序，没列进顺序的排在后面）→ parseBoardContent → buildBoardFile 生成文件头（大纲按阅读顺序）
// 元素用 parseBoardContent 规整后的原样，不用 buildBoardFile 的 items：那是给导出用的，会把网页嵌入删到只剩 <title>、
// 改写文字里的分享链接（boardFileJsonReplacer），而这里的文件就是原件，写回不能丢内容。
// 写出的文本不带 preview，自己排版成「一个元素一行」，改动在 diff 里一目了然。
// 只有 board/meta 和 elements/* 进文件；board/inks、board/timer、board/claim-* 文件里存不下，只在内存里。
import {
  BOARD_FILE_FORMAT,
  BOARD_FILE_VERSION,
  buildBoardFile,
  composeBoard,
  decomposeBoard,
  orderElementsForReading,
  parseBoardContent,
  parseBoardFile,
} from './oa/board-core.mjs';
import { BufferError } from './errors.mjs';

const badFile = (message) => new BufferError('bad_file', message);

/** 文件文本 → { documents: Map(路径 → 文档), url }。不是能完整读入的版本 1 白板文件就抛 bad_file，不猜。 */
export function parseBoardText(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw badFile(`不是合法的 JSON：${error.message}`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw badFile('文件内容不是 JSON 对象');
  if (value.format !== BOARD_FILE_FORMAT) throw badFile(`format 应为 ${JSON.stringify(BOARD_FILE_FORMAT)}，文件里是 ${JSON.stringify(value.format)}`);
  if (value.version !== BOARD_FILE_VERSION) throw badFile(`只认 version ${BOARD_FILE_VERSION}，文件里是 ${JSON.stringify(value.version)}`);
  if (!Array.isArray(value.items)) throw badFile('items 应为数组');
  const parsed = parseBoardFile(value);
  // OA 规整时会丢掉读不了的元素（类型不认识、id 不合法或重复等）。照样载入的话，下次写回就把它们从文件里删了，所以拒绝。
  const kept = new Set(parsed.elements.map((element) => element.id));
  const dropped = value.items.map((item, index) => (kept.delete(item?.id) ? null : typeof item?.id === 'string' ? item.id : `第 ${index + 1} 项`)).filter(Boolean);
  if (dropped.length > 0) throw badFile(`有元素读不了，为免写回时丢掉，不载入：${dropped.join('、')}`);
  const documents = decomposeBoard({ title: parsed.title, content: { elements: parsed.elements } });
  return { documents, url: parsed.url };
}

const line = (value) => JSON.stringify(value);

/** db 文档 → 文件文本（不带 preview）。`url` 是载入时文件里的 url，原样保留。 */
export function boardText(documents, url) {
  const composed = composeBoard(documents);
  const content = parseBoardContent({ elements: composed.content.elements });
  const { items: _exported, ...head } = buildBoardFile(
    { title: composed.title, content },
    { ...(url !== undefined ? { url } : {}), readingOrder: (elements) => orderElementsForReading(elements) },
  );
  const fields = Object.entries(head).map(([key, value]) => `  ${line(key)}: ${line(value)},`);
  const rows = content.elements.map((item) => `    ${line(item)}`).join(',\n');
  return `{\n${fields.join('\n')}\n  "items": [${rows ? `\n${rows}\n  ` : ''}]\n}\n`;
}
