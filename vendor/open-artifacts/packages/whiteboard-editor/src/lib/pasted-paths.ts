// 已修改（Coda Artifacts）：新增文件。认出粘贴的文字是不是图片文件的路径（Finder 复制图片时剪贴板里只有路径）。见 vendor/open-artifacts/CHANGES.md。
/**
 * Pasted text that names picture files: a Mac clipboard after copying
 * pictures in Finder holds their paths, which a page that cannot read the
 * files sees as text. Pure.
 */

/** Picture file extensions a pasted path may end with (the importer's picture types). */
export const PICTURE_PATH = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/**
 * The picture file paths a pasted text consists of (one per line: absolute
 * paths, `file://` addresses or paths relative to the conversation's folder),
 * or `undefined` when it is anything else.
 */
export function pastedPicturePaths(text: string): string[] | undefined {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
  if (lines.length === 0 || lines.length > 20) return undefined;
  for (const line of lines) {
    if (!PICTURE_PATH.test(line)) return undefined;
    if (/^[a-z][a-z0-9+.-]*:/i.test(line) && !line.startsWith('file://')) return undefined;
    if (/\s{2,}|\t/.test(line)) return undefined;
  }
  return lines;
}

