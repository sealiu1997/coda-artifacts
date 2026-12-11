// 重新载入视图（plugin/view/host/reload.mjs）：跳回入口用 location.replace(入口地址)，不用 location.reload()（Coda 客户端会取消它）；
// 约 2 秒后页面还在就交出说明，有 coda.close 才给关掉视图的函数；「换一个白板」清不掉上次打开就不跳；新的一次开始时收起上一次的提示和计时器。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { entryOf, reloader, STUCK_MS, stuckNotice } from '../plugin/view/host/reload.mjs';

const ENTRY = 'coda-view://view/view/index.html';
const fakeLocation = () => {
  const calls = [];
  return { calls, replace: (url) => calls.push(['replace', url]), reload: () => calls.push(['reload']) };
};
/** 跳转都不生效的重新载入控制；shown 是 show 收到的每一次（null 是收起）。 */
const setup = (coda = {}) => {
  const location = fakeLocation();
  const shown = [];
  const control = reloader({ location, entry: ENTRY, coda, show: (state) => shown.push(state) });
  return { location, shown, control, now: () => shown.at(-1) };
};
const failing = async () => { throw new Error('连不上插件模块'); };

test('跳回入口：用 replace，地址是启动时的地址去掉 #', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(entryOf(`${ENTRY}#board=1`), ENTRY);
  assert.equal(entryOf(ENTRY), ENTRY);
  const { location, control } = setup();
  control.reopen();
  assert.deepEqual(location.calls, [['replace', ENTRY]]);
});

test('跳转没发生：约 2 秒后交出说明，之前不交', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { control, now } = setup();
  control.reopen();
  t.mock.timers.tick(STUCK_MS - 1);
  assert.equal(now(), null);
  t.mock.timers.tick(1);
  assert.equal(now().text, '没能重新载入视图。关掉白板视图再打开就行。');
  assert.equal(STUCK_MS, 2000);
});

test('说明：有 coda.close 才有关掉视图的函数；「上次打开已经清掉」只在清掉之后写', () => {
  let closed = 0;
  const withClose = stuckNotice({ forgotten: true, coda: { close: () => { closed += 1; } } });
  assert.equal(withClose.text, '上次打开的白板已经清掉。没能重新载入视图。关掉白板视图再打开就行。');
  withClose.close();
  assert.equal(closed, 1);
  const reopenOnly = stuckNotice({ forgotten: false, coda: {} });
  assert.equal(reopenOnly.text, '没能重新载入视图。关掉白板视图再打开就行。');
  assert.equal(reopenOnly.close, null);
  assert.equal(stuckNotice({ forgotten: false, coda: undefined }).close, null);
});

test('换一个白板：清掉了才跳，被挡时说明写上已经清掉；清不掉不跳，写明原因', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ok = setup();
  await ok.control.switchBoard(async () => {});
  assert.deepEqual(ok.location.calls, [['replace', ENTRY]]);
  t.mock.timers.tick(STUCK_MS);
  assert.match(ok.now().text, /^上次打开的白板已经清掉。/);
  const bad = setup();
  await bad.control.switchBoard(failing);
  assert.deepEqual(bad.location.calls, []);
  assert.deepEqual(bad.now(), { text: '没能清掉上次打开的白板，没有换：连不上插件模块', close: null });
  t.mock.timers.tick(STUCK_MS);
  assert.equal(bad.now().text, '没能清掉上次打开的白板，没有换：连不上插件模块');
});

test('先出现退路，再换一个白板且清不掉：看到的是失败原因，旧的退路不会再盖上来', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { control, now } = setup({ close() {} });
  control.reopen();
  t.mock.timers.tick(STUCK_MS);
  assert.match(now().text, /没能重新载入视图/);
  await control.switchBoard(failing);
  assert.deepEqual(now(), { text: '没能清掉上次打开的白板，没有换：连不上插件模块', close: null });
  // 上一次的计时器还没到点时就开始新的一次：它被停掉，不会盖住失败原因。
  control.reopen();
  t.mock.timers.tick(STUCK_MS - 1);
  await control.switchBoard(failing);
  t.mock.timers.tick(STUCK_MS);
  assert.deepEqual(now(), { text: '没能清掉上次打开的白板，没有换：连不上插件模块', close: null });
});

test('两次清除重叠、第一次比第二次晚返回：看到的是第二次的结果', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  // 第一次清掉了（晚到），第二次清不掉：只显示第二次的失败原因，不跳转、到点也不出退路。
  {
    const { location, control, now } = setup({ close() {} });
    const first = deferred();
    const second = deferred();
    const one = control.switchBoard(() => first.promise);
    const two = control.switchBoard(() => second.promise);
    second.reject(new Error('第二次清不掉'));
    await two;
    first.resolve();
    await one;
    assert.deepEqual(location.calls, []);
    t.mock.timers.tick(STUCK_MS);
    assert.deepEqual(now(), { text: '没能清掉上次打开的白板，没有换：第二次清不掉', close: null });
  }
  // 第一次清不掉（晚到），第二次清掉了：只跳一次，到点出第二次的退路，不出第一次的失败原因。
  {
    const { location, control, now } = setup({ close() {} });
    const first = deferred();
    const second = deferred();
    const one = control.switchBoard(() => first.promise);
    const two = control.switchBoard(() => second.promise);
    second.resolve();
    await two;
    first.reject(new Error('第一次清不掉'));
    await one;
    assert.deepEqual(location.calls, [['replace', ENTRY]]);
    assert.equal(now(), null);
    t.mock.timers.tick(STUCK_MS);
    assert.equal(now().text, '上次打开的白板已经清掉。没能重新载入视图。关掉白板视图再打开就行。');
  }
});

// 视图里不再有整页重载，OA 编辑器的构建产物（plugin/view/editor/）也算：OA 自带服务端（createLocalProvider）访问权变化时的
// location.reload() 已随那条走不到的路径从源码里删掉（vendor/open-artifacts/CHANGES.md 2026-12-12）。
test('视图代码里没有 location.reload(', async () => {
  const view = fileURLToPath(new URL('../plugin/view/', import.meta.url));
  const files = (await readdir(view, { recursive: true })).filter((name) => /\.(mjs|js|html)$/.test(name));
  assert.ok(files.includes('host/shell.mjs'));
  assert.ok(files.some((name) => name.startsWith('editor/assets/')), '编辑器产物也在检查之列');
  for (const name of files) assert.ok(!(await readFile(join(view, name), 'utf8')).includes('location.reload('), name);
});
