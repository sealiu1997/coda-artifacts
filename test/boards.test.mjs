// 视图入口和外壳的 boards 服务：列出工作目录里的白板、新建示例白板、按会话记住上次打开的白板、列出能发批注的会话；
// 以及入口的按路径打开（输入的整理，和交给 /open 后的核对）。
import assert from 'node:assert/strict';
import { copyFile, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { pathOfInput, problemOfInput } from '../plugin/view/host/entry.mjs';
import { mockCoda, request, SAMPLE, tempDir, workspaceOf } from './support/mock-coda.mjs';

async function start(options = {}) {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const mock = mockCoda({ state, threads: { s1: workspaceOf(workspace) }, ...options });
  return { workspace, state, mock, handler: boardsHandler(mock.coda, SAMPLE, state) };
}
const post = async (handler, path, body) => {
  const response = await request(handler, 'POST', path, body);
  return { status: response.status, body: await response.json() };
};

test('列出工作目录里的 .board.json：逐层按名字排序，不进 node_modules 和点开头的目录', async () => {
  const { workspace, handler } = await start();
  for (const dir of ['a', 'node_modules', '.git']) await mkdir(join(workspace, dir));
  for (const file of ['board.board.json', 'a/b.board.json', 'node_modules/x.board.json', '.git/y.board.json', 'other.json']) await writeFile(join(workspace, file), '{}');
  const response = await request(handler, 'POST', '/list', { session: 's1' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { boards: [{ path: 'a/b.board.json' }, { path: 'board.board.json' }] });
});

test('新建示例白板：在工作目录下写 sample.board.json（示例原样），已有的不覆盖', async () => {
  const { workspace, handler } = await start();
  assert.deepEqual(await (await request(handler, 'POST', '/list', { session: 's1' })).json(), { boards: [] });
  const response = await request(handler, 'POST', '/sample', { session: 's1' });
  assert.deepEqual(await response.json(), { path: 'sample.board.json' });
  const file = join(workspace, 'sample.board.json');
  assert.equal(await readFile(file, 'utf8'), await readFile(SAMPLE, 'utf8'));
  await writeFile(file, '{"mine":true}');
  assert.deepEqual(await (await request(handler, 'POST', '/sample', { session: 's1' })).json(), { path: 'sample.board.json' });
  assert.equal(await readFile(file, 'utf8'), '{"mine":true}');
});

test('缺会话、查不到会话、不认识的地址', async () => {
  const { handler } = await start();
  assert.equal((await request(handler, 'POST', '/list', {})).status, 400);
  const unknown = await request(handler, 'POST', '/sample', { session: 'nobody' });
  assert.equal(unknown.status, 503);
  assert.equal((await unknown.json()).error.code, 'unavailable');
  assert.equal((await request(handler, 'GET', '/list')).status, 404);
});

test('上次打开的白板：按会话记在状态目录里，各会话分开；清掉后没有；会话编号散列后作文件名', async () => {
  const { handler, state } = await start();
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
  assert.deepEqual((await post(handler, '/remember', { session: 's1', path: 'docs/a.board.json' })).body, {});
  await post(handler, '/remember', { session: 's2/../x', path: 'b.board.json' });
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: 'docs/a.board.json' });
  assert.deepEqual((await post(handler, '/last', { session: 's2/../x' })).body, { path: 'b.board.json' });
  assert.deepEqual((await post(handler, '/last', { session: 's3' })).body, { path: null });
  for (const name of await readdir(join(state, 'last'))) assert.match(name, /^[0-9a-f]{24}\.json$/);
  // 重启模块（新的处理函数，同一个状态目录）还记得。
  const again = boardsHandler(mockCoda({ state }).coda, SAMPLE, state);
  assert.deepEqual((await post(again, '/last', { session: 's1' })).body, { path: 'docs/a.board.json' });
  assert.deepEqual((await post(handler, '/forget', { session: 's1' })).body, {});
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
  assert.deepEqual((await post(handler, '/last', { session: 's2/../x' })).body, { path: 'b.board.json' });
  assert.equal((await post(handler, '/remember', { session: 's1' })).body.error.code, 'invalid');
});

test('能发批注的会话：只列检出目录和文件一样的（同项目、未归档、工作目录就绪），本会话在第一个', async (t) => {
  const { workspace, state, mock } = await start();
  const worktree = await tempDir('coda-artifacts-wt-');
  await symlink(workspace, join(worktree, 'link'));
  const thread = (id, project = 'project-1', status = {}) => ({ id, spec: { project, parent: null }, status: { title: `标题 ${id}`, archived: false, ...status } });
  Object.assign(mock.threads, {
    same: workspaceOf(workspace),
    viaLink: workspaceOf(join(worktree, 'link')), // 经链接到同一个目录：按 realpath 比，算同一个
    otherTree: workspaceOf(worktree), // 同项目的另一个工作树
    archived: workspaceOf(workspace),
    preparing: workspaceOf(null, 'preparing'),
    broken: new Error('查不到'),
    otherProject: workspaceOf(workspace),
  });
  const sessions = [thread('s1'), thread('same'), thread('viaLink'), thread('otherTree'), thread('archived', 'project-1', { archived: true }), thread('preparing'), thread('broken'), thread('otherProject', 'project-2')];
  const handler = boardsHandler(mockCoda({ state, threads: mock.threads, sessions }).coda, SAMPLE, state);
  const buffer = createBuffer({ coda: mock.coda, state });
  t.after(() => buffer.close());
  await copyFile(SAMPLE, join(workspace, 'board.board.json'));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const { body } = await post(handler, '/sessions', { session: 's1', id });
  assert.deepEqual(body, { listed: true, sessions: [
    { id: 's1', title: '标题 s1', current: true },
    { id: 'same', title: '标题 same', current: false },
    { id: 'viaLink', title: '标题 viaLink', current: false },
  ] });
  // 列不出（没有 read 权限、平台不支持）：只给本会话，写明原因。
  const refused = boardsHandler(mockCoda({ state, threads: mock.threads, sessions: new Error('没有权限') }).coda, SAMPLE, state);
  assert.deepEqual((await post(refused, '/sessions', { session: 's1', id })).body, { listed: false, reason: '列不出会话：没有权限', sessions: [{ id: 's1', title: '当前会话', current: true }] });
  assert.equal((await post(handler, '/sessions', { session: 's1', id: '0'.repeat(24) })).body.error.code, 'not_found');
});

test('按路径打开：输入里的引号、空白、file:// 去掉；不是 .board.json 的先挡下；其余交给 /open 核对（相对、绝对、出了工作目录、解开链接后不是白板）', async (t) => {
  assert.equal(pathOfInput('  docs/a.board.json \n'), 'docs/a.board.json');
  assert.equal(pathOfInput('"/home/me/My Board.board.json"'), '/home/me/My Board.board.json');
  assert.equal(pathOfInput("'b.board.json'"), 'b.board.json');
  assert.equal(pathOfInput('file:///home/me/My%20Board.board.json'), '/home/me/My Board.board.json');
  assert.equal(problemOfInput(''), '先输入白板的路径');
  assert.equal(problemOfInput('notes.json'), '只能打开 .board.json 文件');
  assert.equal(problemOfInput('a.board.json'), null);

  const { workspace, state, mock } = await start();
  const buffer = createBuffer({ coda: mock.coda, state });
  t.after(() => buffer.close());
  const files = filesHandler(buffer, null, state);
  const outside = await tempDir();
  await mkdir(join(workspace, 'docs'));
  await copyFile(SAMPLE, join(workspace, 'docs', 'plan.board.json'));
  await copyFile(SAMPLE, join(outside, 'x.board.json'));
  await writeFile(join(workspace, 'notes.json'), '{}');
  await symlink(join(workspace, 'notes.json'), join(workspace, 'disguised.board.json'));
  const open = async (typed) => {
    const response = await request(files, 'POST', '/open', { session: 's1', path: pathOfInput(typed) });
    const body = await response.json();
    return response.ok ? body.path : body.error.code;
  };
  assert.equal(await open('docs/plan.board.json'), 'docs/plan.board.json');
  assert.equal(await open('./docs/../docs/plan.board.json'), 'docs/plan.board.json');
  assert.equal(await open(`"${join(workspace, 'docs', 'plan.board.json')}"`), 'docs/plan.board.json');
  assert.equal(await open(`file://${join(workspace, 'docs', 'plan.board.json')}`), 'docs/plan.board.json');
  assert.equal(await open(join(outside, 'x.board.json')), 'outside_workspace');
  assert.equal(await open('../x.board.json'), 'not_found');
  assert.equal(await open('disguised.board.json'), 'not_board');
  assert.equal(await open('nothing.board.json'), 'not_found');
});
