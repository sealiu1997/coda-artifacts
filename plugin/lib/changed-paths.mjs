// 两版文档的比较：缓冲层和格式适配器（formats/board.mjs）都用。单独成文件，是因为 history.mjs → files.mjs → formats/ 已经有 import，适配器不能再 import history.mjs。
import { isDeepStrictEqual } from 'node:util';

/** 两份文档（路径 → 文档）里不一样的路径，排序。 */
export function changedPaths(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])].filter((path) => !isDeepStrictEqual(before.get(path) ?? null, after.get(path) ?? null)).sort();
}
