// 已修改（Coda Artifacts）：新增文件。faceNameResolver 原在 services/export.ts（整板导出已裁掉），版本预览还要用，挪到这里；不再查在线成员（多人协作已裁掉）。见 vendor/open-artifacts/CHANGES.md。
/**
 * Display names by person id, for face sticker initials in a painted board
 * (the version preview): note authors and the viewer.
 */

import { useBoard } from '../state/board.ts';
import { maybeSession } from './session.ts';

/** Display names by person id, for face sticker initials: note authors and the viewer. */
export function faceNameResolver(): (personId: string) => string | undefined {
  const names = new Map<string, string>();
  for (const element of useBoard.getState().board.content.elements)
    if (element.type === 'note' && element.authorId !== undefined && element.author !== undefined) names.set(element.authorId, element.author);
  const session = maybeSession();
  if (session) {
    names.set(session.viewer.id, session.viewer.name);
  }
  return (personId) => names.get(personId);
}
