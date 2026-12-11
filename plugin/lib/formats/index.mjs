// 格式适配器的登记：按扩展名找文件的格式。缓冲层只经适配器处理格式。
//
// 一个适配器（见 formats/board.mjs）：
// - name、extensions（登记的扩展名）、labels（报错用的叫法：file、entity、persistedPaths）；
// - limits：{ entities（实体个数上限，超了不写回）, documentBytes（一个文档的 JSON 字节上限） }；
// - isPath(path)：合法的文档路径；isPersisted(path)：进文件的文档（别的只在内存里，不算版本）；
// - entityId(path)：计入限额的实体编号，别的路径为 null；countEntities(documents)；
// - parse(text) → { documents: Map, context }（读不了抛 bad_file），serialize(documents, context) → text；
// - validate(path, data) → 不能收时的原因（字符串），能收为 undefined；
// - merge(path, base, mine, theirs) → { value, conflict }，合不了为 null（外部改动与内存两边都改了时）；
// - mergeIncoming(path, current, incoming, exists) → 人（视图）写进来的文档和模块现在的合并后的值；
// - normalize(documents, touched) → Map(路径 → 新值或 null)：让内存和写出再读回的文件一致要一并改的文档（touched：这一批写到的路径）。
import { BufferError } from '../errors.mjs';
import { boardFormat } from './board.mjs';

const FORMATS = [boardFormat];
const EXTENSIONS = FORMATS.flatMap((format) => format.extensions);

/** 路径对应的格式；不是字符串或没有登记的扩展名抛 not_board。 */
export function formatOf(path) {
  const format = typeof path === 'string' ? FORMATS.find((one) => one.extensions.some((extension) => path.endsWith(extension))) : undefined;
  if (!format) throw new BufferError('not_board', `只能打开 ${EXTENSIONS.join('、')} 文件`);
  return format;
}
