// 外壳栏的保存状态（plugin/view/host/save-state.mjs）：「改动没被收下」跟着编辑器报的搁置列表（editor-sync）走，撤销后列表变空，提示随之消失；
// 原因优先用模块拒收那批时说的。编辑器还有没送出、没搁置的改动（pending 多于 parked）时不写「已保存」；暂时性的拒绝写在第一段「还没保存，正在重试」，
// 下一次写成功或编辑器没有要送的了就清。编辑器那一侧的搁置列表见 test/editor.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { saveState } from '../plugin/view/host/save-state.mjs';

const receipt = (seq, ...paths) => ({ type: 'write-end', receipt: { seq, documents: Object.fromEntries(paths.map((path) => [path, {}])) } });
const failed = (code, message, parked, ...paths) => ({ type: 'write-failed', error: { code, message }, paths, parked });
// 编辑器的同步状态：pending 是没写完的文档数，含搁置的（OA live-store 的 pendingCount），这里默认只有搁置的那几处。
const editor = (...parked) => ({ type: 'editor-sync', pending: parked.length, parked });
const waiting = (pending, ...parked) => ({ type: 'editor-sync', pending, parked });
const parkedDoc = (path, message = 'This change can’t be stored (白板最多 800 个元素).', refused = false) => ({ path, message, refused });

function stepper() {
  const state = saveState();
  return (...events) => {
    for (const event of events) state.take(event);
    return state.text();
  };
}

test('拒收回执到达之后撤销：编辑器列出搁置时提示（用模块的原因），撤销后编辑器的列表变空，提示消失', () => {
  const step = stepper();
  assert.equal(step({ type: 'snapshot', seq: 0, saved: true, problem: null }), '已保存');
  // 模块拒收一批（两个路径）；编辑器只把真正搁置的 a 列出来。
  step({ type: 'write-start' }, failed('too_many_elements', '白板最多 800 个元素', true, 'elements/a', 'elements/b'));
  assert.equal(step(editor(parkedDoc('elements/a'))), '已保存 · 有 1 处改动模块没收下，不再重试：白板最多 800 个元素');
  // 撤销：编辑器的列表变空。没有新的写，提示也消失。
  assert.equal(step(editor()), '已保存');
});

test('拒收回执到达之前撤销：模块拒收了，但编辑器没有搁置任何文档，就不提示', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, { type: 'write-start' });
  // 写还在路上就撤销了；拒收回执到达，编辑器的搁置列表仍是空的。
  assert.equal(step(failed('invalid', '不是 OA 能读的元素', true, 'elements/a'), editor()), '已保存');
});

test('只有外壳这边的拒收、没有编辑器的列表时不提示（不再按整批的路径猜）', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, { type: 'write-start' });
  assert.equal(step(failed('too_many_elements', '白板最多 800 个元素', true, 'elements/a')), '已保存');
});

test('编辑器自己挡下的（refused）用编辑器的说法；暂时性的拒绝写在第一段，下一次写成功就清', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null });
  assert.equal(step(editor(parkedDoc('elements/a', 'Text over 20000 characters', true))), '已保存 · 有 1 处改动存不了，不再重试：Text over 20000 characters');
  assert.equal(step({ type: 'write-start' }, failed('unavailable', '连不上', false, 'elements/c')), '还没保存，正在重试：改动没送到模块（连不上插件模块：连不上） · 有 1 处改动存不了，不再重试：Text over 20000 characters');
  assert.equal(step({ type: 'write-start' }, receipt(1, 'elements/c'), { type: 'saved', seq: 2 }), '已保存 · 有 1 处改动存不了，不再重试：Text over 20000 characters');
  assert.equal(step(editor()), '已保存');
});

test('几处以编辑器为准；同一路径后来写成功，模块的原因不再拿来用', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, { type: 'write-start' }, failed('too_many_elements', '白板最多 800 个元素', true, 'elements/a'));
  assert.match(step(editor(parkedDoc('elements/a'), parkedDoc('elements/b'))), /有 2 处改动模块没收下/);
  step({ type: 'write-start' }, receipt(3, 'elements/b'), { type: 'saved', seq: 4 });
  // a 写成功了，编辑器又因别的原因把它搁置：用编辑器的说法。
  step({ type: 'write-start' }, receipt(5, 'elements/a'), { type: 'saved', seq: 6 });
  assert.equal(step(editor(parkedDoc('elements/a', '另一个原因'))), '已保存 · 有 1 处改动模块没收下，不再重试：另一个原因');
});

test('页面重开（新的保存状态）不带上次的提示', () => {
  const before = stepper();
  before({ type: 'write-start' }, failed('invalid', '不是 OA 能读的元素', true, 'elements/a'));
  assert.match(before(editor(parkedDoc('elements/a'))), /模块没收下/);
  const reopened = stepper();
  assert.equal(reopened({ type: 'snapshot', seq: 0, saved: true, problem: null }), '已保存');
});

// 第二次整体评审 #1：改动还没进模块时栏上不能显示「已保存」，人看到「已保存」就关掉视图，没送出的改动就丢了。
test('冲突后等重试：第一段写明还没保存、正在重试，不出现「已保存」；重试成功、写回后回到「已保存」', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null });
  // 人删一个元素，agent 刚改过它：编辑器发出（在途也算 pending），模块以 conflict 拒绝，编辑器留着它、退避后重发。
  assert.equal(step(waiting(1), { type: 'write-start' }), '保存中');
  assert.equal(step(failed('conflict', 'elements/e3 已被别处改过', false, 'elements/e3')), '还没保存，正在重试：改动没送到模块（和别处的改动撞上了：elements/e3 已被别处改过）');
  // 退避期间人又改了别处：还是那一行，不是「已保存」。
  assert.equal(step(waiting(2)), '还没保存，正在重试：改动没送到模块（和别处的改动撞上了：elements/e3 已被别处改过）');
  // 重发出去、还没回执：仍写着在重试（上一次的拒绝还没被成功的写盖过）。
  assert.equal(step({ type: 'write-start' }), '还没保存，正在重试：改动没送到模块（和别处的改动撞上了：elements/e3 已被别处改过）');
  // 重试成功：回执到了、模块还没写回文件，是「保存中」；编辑器写完、模块写回，回到「已保存」。
  assert.equal(step(receipt(3, 'elements/e3')), '保存中');
  assert.equal(step(waiting(0)), '保存中');
  assert.equal(step({ type: 'saved', seq: 3 }), '已保存');
});

test('log_failed 等暂时性的拒绝同样写在第一段；模块报的写回问题在时排在它后面', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, waiting(1), { type: 'write-start' });
  assert.equal(step(failed('log_failed', '磁盘满了', false, 'elements/a')), '还没保存，正在重试：改动没送到模块（操作记录写不进去：磁盘满了）');
  assert.equal(step({ type: 'status', problem: { code: 'write_failed', message: '没有权限' } }), '写回失败：没有权限 · 还没保存，正在重试：改动没送到模块（操作记录写不进去：磁盘满了）');
});

test('编辑器攒批、还没发出：模块里什么都没变，栏上也是「保存中」；只剩搁置的改动时照旧「已保存」加搁置提示', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null });
  assert.equal(step(waiting(1)), '保存中');
  assert.equal(step(waiting(0)), '已保存');
  // 搁置的那处算在 pending 里，不算没送出的。
  assert.equal(step(waiting(1, parkedDoc('elements/a', 'Text over 20000 characters', true))), '已保存 · 有 1 处改动存不了，不再重试：Text over 20000 characters');
  assert.equal(step(waiting(2, parkedDoc('elements/a', 'Text over 20000 characters', true))), '保存中 · 有 1 处改动存不了，不再重试：Text over 20000 characters');
});

test('被拒后撤销了那处改动：编辑器没有要送的了，「正在重试」随之消失', () => {
  const step = stepper();
  step({ type: 'snapshot', seq: 0, saved: true, problem: null }, waiting(1), { type: 'write-start' }, failed('unavailable', '连不上', false, 'elements/a'));
  assert.equal(step(waiting(1)), '还没保存，正在重试：改动没送到模块（连不上插件模块：连不上）');
  assert.equal(step(waiting(0)), '已保存');
});
