// 保存状态：按 capabilities/db.mjs 交来的事件和编辑器报来的同步状态，算出外壳栏上那一行字（保存中 / 已保存 / 写回失败，有问题时接着写原因）。
// 不碰页面，单元测试直接用（test/save-state.test.mjs）。
// 「改动没被收下」跟着编辑器走：编辑器（OA 的 live-store）把搁置、不再重试的文档列在同步状态里（window 事件 openartifacts:sync，
// 见 vendor/open-artifacts/packages/whiteboard-editor/src/services/host-sync.ts），外壳转成 editor-sync 事件交到这里。撤销了那处改动，编辑器的列表里就没有它，提示随之消失。
// 同一事件里的 pending 是编辑器还没写完的文档数（攒着没发的、在途的、搁置的都算）。比搁置的多，就还有改动没进模块，栏上不能写「已保存」。

// 模块的问题码（status 事件、写入失败）→ 提示，见 docs/module-api.md 第 3、4 节。
const PROMPTS = {
  write_failed: '写回失败',
  bad_file: '文件读不了，暂停写回',
  missing: '文件不在了，暂停写回',
  outside_workspace: '文件已不在工作目录内，暂停写回',
  too_many_elements: '元素超过 800 个，暂停写回',
  log_failed: '操作记录写不进去',
  conflict: '和别处的改动撞上了',
  invalid: '改动没被模块收下',
  not_found: '模块里找不到这个文件',
  unavailable: '连不上插件模块',
};
// 这些问题在时，改动只在模块内存里，没进文件。
const UNSAVED = new Set(['write_failed', 'bad_file', 'missing', 'outside_workspace', 'too_many_elements']);
const promptOf = (code, message) => `${PROMPTS[code] ?? code}${message ? `：${message}` : ''}`;

/**
 * 保存状态。事件（db.mjs 的 report）：经请求取到的 snapshot，事件流里模块的 change、saved、status，这一页的 write-start、write-end、write-failed、connection；
 * 外壳转来的编辑器同步状态 editor-sync（{ pending, parked: [{ path, message, refused }] }）。
 * - 保存中：这一页有写还没回执，编辑器还有没送出、也没搁置的改动（pending 多于 parked：攒着没发、等重试的），
 *   或模块收下的改动（人、agent 的，不含外部改动）序号比最后一次写回新；
 * - 还没保存，正在重试：这一页的写被暂时拒绝（unavailable、conflict、log_failed、平台拒收等），编辑器还留着这些改动、稍后重发。
 *   写在第一段，代替「保存中」，不和「已保存」同时出现；下一次写成功、或编辑器那边没有要送的了（如撤销了）就清。
 * - 已保存：都写回了；写回失败等：模块报的问题（status）还在。
 * - 改动没被收下：编辑器报的搁置列表不空就提示，几处、原因以编辑器为准；原因优先用模块拒收那批时说的（write-failed 带 parked），
 *   编辑器自己挡下的（refused，如超长）用编辑器的说法。
 * 回答 { take(event), text() }。
 */
export function saveState() {
  let writing = 0;
  let changed = -1; // 最新一条人或 agent 改动的序号
  let saved = -1; // 最后一次写回时的序号
  let problem = null; // 模块报的问题
  let refused = null; // 这一页最近一次暂时性被拒的原因，下一次写成功就清掉
  let parked = []; // 编辑器报来的搁置的文档：{ path, message, refused }
  let unsent = false; // 编辑器还有没送出、也没搁置的改动
  const reasons = new Map(); // 路径 → 模块拒收时说的原因，只用来写提示；有没有、几处看 parked
  let connected = true;
  const take = (event) => {
    switch (event.type) {
      case 'snapshot':
        // 新纪元或重连补不了：序号重新从快照算起。
        changed = event.seq;
        saved = event.saved ? event.seq : -1;
        problem = event.problem;
        break;
      case 'change':
        if (event.actor !== 'external') changed = Math.max(changed, event.seq);
        break;
      case 'saved':
        saved = event.seq;
        break;
      case 'status':
        problem = event.problem;
        break;
      case 'write-start':
        writing += 1;
        break;
      case 'write-end':
        writing -= 1;
        refused = null;
        for (const path of Object.keys(event.receipt.documents)) reasons.delete(path);
        changed = Math.max(changed, event.receipt.seq);
        break;
      case 'write-failed':
        writing -= 1;
        if (event.parked) for (const path of event.paths) reasons.set(path, event.error);
        else refused = event.error;
        break;
      case 'editor-sync':
        parked = event.parked ?? [];
        unsent = (event.pending ?? 0) > parked.length;
        if (!unsent) refused = null; // 编辑器那边没有要送的了，不会再重试
        break;
      case 'connection':
        connected = event.connected;
        break;
    }
  };
  const text = () => {
    const parts = [];
    const retrying = refused && `还没保存，正在重试：改动没送到模块（${promptOf(refused.code, refused.message)}）`;
    if (problem && UNSAVED.has(problem.code)) {
      parts.push(promptOf(problem.code, problem.message));
      if (retrying) parts.push(retrying);
    } else parts.push(retrying || (writing > 0 || unsent || changed > saved ? '保存中' : '已保存'));
    if (problem && !UNSAVED.has(problem.code)) parts.push(promptOf(problem.code, problem.message));
    if (parked.length > 0) {
      const last = parked.at(-1);
      const reason = last.refused ? null : reasons.get(last.path);
      parts.push(`有 ${parked.length} 处改动${last.refused ? '存不了' : '模块没收下'}，不再重试：${reason?.message ?? last.message}`);
    }
    if (!connected) parts.push('和模块断开了，正在重连');
    return parts.join(' · ');
  };
  return { take, text };
}
