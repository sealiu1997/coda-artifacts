// 视图这一侧的错误。错误码一张表在插件目录的 lib/errors.mjs（模块也用它），视图按相对路径载入。
export { ERRORS } from '../../lib/errors.mjs';

// 能力方法失败时的错误，形状同 OA 的 ArtifactError（runtime/src/capabilities.ts）：编辑器按 code 判断；conflict 另带 paths（每个不符的文档的 path、expected、actual）。
export class ArtifactError extends Error {
  constructor(code, message, paths) {
    super(message);
    this.name = 'ArtifactError';
    this.code = code;
    if (paths) this.paths = paths;
  }
}
