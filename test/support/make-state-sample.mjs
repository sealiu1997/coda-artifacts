// 生成 0.1.2 状态目录样本：用插件代码真实跑一遍，把落盘的状态目录、最后的白板文件和当时的预期结果存进 test/fixtures/state-0.1.2/。
// 用法：node test/support/make-state-sample.mjs [--plugin <plugin 目录，默认本仓库的 plugin/>] [--out <输出目录>] [--allow-dirty]
// - 所有文件都是插件代码写出来的，不手写。过程：打开示例白板，人、agent、外部改动各改几次，加一张超过 4 KiB 的图片（ops.jsonl 里引用 blob），
//   一直写到存下第一份快照（第 50 版），再用工具和视图的路由各恢复一次旧版本，建批注线程（回复、已处理、表情、改、拖），
//   发给会话（送到、没送到、会话不在）、问 agent，记下「上次打开」，最后正常关闭（写回、记写回标记）。
// - 时间：每一步之间把假时钟拨前一段（只改 Date，不碰别的），让列表里有「相隔超过 2 分钟不合并」的情形。
// - 输出里不放本机路径：meta.json 和 last/*.json 的 checkout 换成占位 <WORKSPACE>（只换这两处，别的字节原样）；写完扫一遍整个输出，
//   有临时目录、家目录、用户名就报错。文件编号由检出目录算出，样本里的编号是生成时那个临时目录算出的；测试载入时改的位置字段见 test/state-sample.test.mjs。
// - 预期（expected.json）：关闭前跑 test/support/state-sample.mjs 的 readAll；复制样本之后，在临时目录里再载入一次跑 restoreAll（写入）。
// - 只在 plugin/ 没有未提交的改动时跑（--allow-dirty 除外）：样本要对得上它写明的那个提交。
// - 只能用 0.1.2 的插件生成（开头核对 plugin/package.json 的版本）：用别的版本的插件，请求的形状、写出的状态都不是 0.1.2 那一版。
//   所以要用 --plugin 指向 0.1.2 那个提交的检出；脚本自己是现在这份。脚本发的服务请求回答不是 200、「上次打开」没记下，都立刻报错停下。
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILE, loadLib, startEnv } from './env.mjs';
import { PLUGIN, SAMPLE, workspaceOf } from './mock-coda.mjs';
import { normalize } from './golden.mjs';
import { readAll, restoreAll } from './state-sample.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PLACEHOLDER = '<WORKSPACE>';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const pluginDir = option('--plugin') ?? PLUGIN;
// 样本复现的那一版：插件版本和提交。换了基线才改这里和 test/fixtures/state-0.1.2/。
const SAMPLE_VERSION = '0.1.2';
const SAMPLE_COMMIT = '88c12c55d371713757c191fd8be4256eb7d4ba01';
const version = JSON.parse(await readFile(join(pluginDir, 'package.json'), 'utf8')).version;
if (version !== SAMPLE_VERSION) {
  throw new Error(`${pluginDir} 是插件 ${version}，这份样本只能用 ${SAMPLE_VERSION} 的插件生成：\`git worktree add <目录> ${SAMPLE_COMMIT}\`，再加 --plugin <目录>/plugin 运行`);
}
const target = resolve(option('--out') ?? join(ROOT, 'test/fixtures/state-0.1.2'));
// 输出目录已存在时，只有空目录或认得出的样本目录（有 manifest.json，里面有 generated 和 files）才会被换掉；别的一律报错退出，什么也不删。
// 生成和校验先在旁边的暂存目录里做完，成功了才换过去。
async function checkTarget() {
  const names = await readdir(target).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (names === null || names.length === 0) return;
  const marker = await readFile(join(target, 'manifest.json'), 'utf8').then(JSON.parse, () => null);
  if (!marker || typeof marker.generated !== 'object' || typeof marker.files !== 'object') throw new Error(`${target} 已存在、不是空目录，也不是这个脚本生成的样本目录（没有 manifest.json）：不删任何东西，换一个 --out`);
}
await checkTarget();
const out = `${target}.new-${randomBytes(4).toString('hex')}`;

const git = (...rest) => execFileSync('git', ['-C', pluginDir, ...rest], { encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD');
if (!args.includes('--allow-dirty') && git('status', '--porcelain', '--', '.') !== '') throw new Error(`${pluginDir} 有未提交的改动：样本要对得上提交 ${commit}，先提交或还原（或加 --allow-dirty）`);

// ---- 假时钟：只拨前，不改别的 ----
const RealDate = Date;
let offset = 0;
globalThis.Date = class extends RealDate {
  constructor(...rest) {
    super(...(rest.length > 0 ? rest : [RealDate.now() + offset]));
  }

  static now() {
    return RealDate.now() + offset;
  }
};
const advance = (ms) => (offset += ms);
const MINUTE = 60_000;

// 一张超过 4 KiB 的图片（SVG 的 data URL）：ops.jsonl 和快照里的 src 存成 blob 引用。
const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 80'><desc>${'示例图片 '.repeat(500)}</desc><rect x='10' y='10' width='100' height='60' fill='#9ec5fe'/></svg>`;
const BIG_IMAGE = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const walk = async (dir, base = dir) => (await Promise.all((await readdir(dir, { withFileTypes: true })).map(async (entry) => (
  entry.isDirectory() ? walk(join(dir, entry.name), base) : [relative(base, join(dir, entry.name))]
)))).flat().sort();

const readme = ({ commit, pluginVersion, fileId, head }) => `# 0.1.2 状态目录样本

白板（\`.board.json\`）的插件状态目录，由 0.1.2 的插件代码真实跑出来，不是手写的。\`test/state-sample.test.mjs\` 把它复制到临时目录载入，
核对版本列表、每一版、两版比较、恢复、批注线程和投递记录，结果与生成时记下的 \`expected.json\` 整体一致。后面几块改版本、批注的内部实现时，拿它当回归基线。

- 生成时的提交：\`${commit}\`（插件版本 ${pluginVersion}）；文件编号 \`${fileId}\`；版本到 ${head}，第 50 版有快照。
- 内容：\`state/files/<编号>/\`（meta.json、ops.jsonl、snapshots/、blobs/、comments.json、deliveries.jsonl）、\`state/last/\`（上次打开的记录）、
  \`workspace/board.board.json\`（生成结束时的白板文件，必须和写回标记对得上）。
- \`manifest.json\`：每个文件的 sha256，测试先核对，防止被手改。\`expected.json\`：生成时记下的预期。
- 位置字段：文件编号由「检出目录 + 路径」算出，meta.json 里有检出目录。样本里 meta.json 和 last/*.json 的 \`checkout\` 是占位 \`<WORKSPACE>\`，
  测试载入时只改三处：目录名和 meta.json 的 \`id\`（换成临时工作目录算出的编号）、meta.json 和 last/*.json 的 \`checkout\`（换成临时工作目录）。别的文件（ops.jsonl、快照、blob、批注、投递记录）一个字节不改。
- 重新生成：只有有意换基线时才做。\`git worktree add <目录> ${commit}\` 取出生成时的提交，再 \`node test/support/make-state-sample.mjs --plugin <目录>/plugin\`；
  脚本只接受 0.1.2 的插件：不加 \`--plugin\`（用现在的 \`plugin/\`）在版本不是 0.1.2 时报错退出，plugin/ 有未提交的改动时也拒绝运行。重新生成后文件编号、时间、批注编号都会变，整个目录一起提交。
`;

const root = await realpath(await mkdtemp(join(tmpdir(), 'coda-state-sample-')));
try {
  const workspace = join(root, 'ws');
  const state = join(root, 'state');
  await mkdir(workspace);
  await mkdir(state);
  const board = join(workspace, FILE);
  await cp(SAMPLE, board);
  const lib = await loadLib(pluginDir);
  const threads = { s1: workspaceOf(workspace), s2: workspaceOf(workspace), s3: workspaceOf(workspace) };
  const tell = (session) => (session === 's3' ? { told: false } : { told: true });
  const env = await startEnv({ lib, workspace, state, threads, tell });
  const { buffer, comments, call, id, boardsSvc } = env;
  const person = (session, writes) => buffer.write(id, writes, { actor: 'person', session });
  const edit = (path, patch) => ({ op: 'update', path, patch });
  const hashOf = async (path) => (await buffer.snapshot(id)).documents.find((doc) => doc.path === path).sha256;
  // 脚本自己发的服务请求：回答不是 200 就停下，写明哪一步、回答了什么。
  const accepted = (what, response) => {
    if (response.status !== 200) throw new Error(`${what}被拒绝（${response.status}）：${JSON.stringify(response.body)}`);
  };
  const version0 = async () => (await buffer.snapshot(id)).version;

  // ---- 版本 ----
  advance(MINUTE);
  await person('s1', [edit('elements/e3', { text: '文件（人改 1）' })]);
  advance(20_000);
  await person('s1', [edit('elements/e4', { text: '缓冲层（人改 2，和上一条合成一条）' })]);
  await person('s1', [{ op: 'set', path: 'board/inks', data: { colors: { brand: '#336699' } } }]); // 只在内存，不是版本
  advance(10 * MINUTE);
  await person('s1', [edit('elements/e8', { text: '相隔十分钟，另起一条' })]);
  await person('s2', [edit('elements/e1', { text: '别的会话的人改的标题' })]);
  const e5 = (await call('read', { file: FILE })).elements.find((element) => element.id === 'e5');
  await call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/e5', patch: { text: 'agent 改的编辑器' }, ifMatch: e5.hash }] });
  await call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/n1', data: { type: 'image', x: 900, y: 0, w: 180, h: 120, src: BIG_IMAGE, style: 'watercolor' }, ifMatch: null }] });
  await call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/n2', data: { type: 'note', x: 900, y: 200, w: 180, h: 120, text: '临时便签' }, ifMatch: null }] });
  await person('s1', [{ op: 'delete', path: 'elements/n2' }]);
  advance(10 * MINUTE);
  // 外部改动：直接换文件，再强制核对一次（不等监听）。
  await buffer.flush(id);
  const raw = JSON.parse(await readFile(board, 'utf8'));
  raw.title = '外部改的标题';
  raw.items.find((item) => item.id === 'e2').text = '数据流（外部改）';
  await writeFile(`${board}.external`, JSON.stringify(raw, null, 2));
  await rename(`${board}.external`, board);
  await buffer.snapshot(id, { checkDisk: true });
  advance(10 * MINUTE);
  // 一直写到存下第一份快照（每 50 个版本一份），再多写几版。
  for (let round = 1; (await version0()) < 53; round += 1) {
    advance(1000);
    await person('s1', [edit('elements/e4', { text: `缓冲层（第 ${round} 轮）` })]);
  }
  advance(10 * MINUTE);
  await call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/e9', patch: { label: '实时' }, ifMatch: await hashOf('elements/e9') }] });
  await person('s2', [edit('board/meta', { title: '改过的标题' })]);
  advance(10 * MINUTE);
  const before = await version0();
  const restored = await call('restore', { file: FILE, version: 9, current: before }); // 工具恢复旧版本
  const one = await env.svc('POST', `/files/${id}/history/restore`, { session: 's1', version: 2, paths: ['elements/e3'] }); // 视图只恢复一个文档
  if (!restored.restored) throw new Error(`恢复没成功：${JSON.stringify(restored)}`);
  accepted('视图恢复一个文档', one);
  advance(MINUTE);
  await person('s1', [edit('elements/e8', { text: '恢复之后又改了一次' })]);

  // ---- 批注、投递、上次打开 ----
  advance(MINUTE);
  const e3 = (text) => ({ anchor: '#wb-e3 > wx50005000:nth-of-type(1)', label: 'Shape "e3"', detail: '白板上的数据库形状', location: { x: 40, y: 170, ids: ['e3'] }, text });
  const t1 = await comments.create(id, e3('这个文件框改成红色'));
  await comments.reply(id, t1.id, '再加个边框', { to: ['Agent'] });
  await comments.send(id, t1.id, { session: 's1' });
  await call('reply', { file: FILE, thread: t1.id, text: '改好了，颜色和边框都加上了' });
  await call('resolve', { file: FILE, thread: t1.id });
  advance(MINUTE);
  const t2 = await comments.create(id, { anchor: '', label: 'Whole board', text: '整块白板的布局再松一点' });
  await comments.send(id, t2.id, { session: 's1', to: 's2' });
  await comments.reply(id, t2.id, '另外加个图例');
  const t3 = await comments.create(id, { anchor: '#wb-board', label: 'Board position', location: { x: 500, y: 600 }, text: '这里空着，放个说明' });
  await comments.react(id, t3.id, t3.messages[0].id, '👍', true);
  await comments.edit(id, t3.id, t3.messages[0].id, '这里空着，放一段说明文字');
  await comments.move(id, t3.id, '#wb-board-moved', { x: 520, y: 640 }, '#wb-board');
  await comments.send(id, t3.id, { session: 's1', to: 's3' }).catch((error) => error); // 没送到：记一行、线程不变
  const t4 = await comments.create(id, { anchor: '', label: 'Whole board', text: '这条人自己处理掉了' });
  await comments.setResolved(id, t4.id, true);
  const gone = await comments.create(id, e3('这条会被删掉'));
  await comments.remove(id, gone.id);
  await comments.send(id, t4.id, { session: 's1', to: 'nobody' }).catch((error) => error); // 会话不在：记「failed」
  await comments.ask(id, { session: 's1', request: { title: '整理布局', text: '把三个形状排整齐', context: { ids: ['e3', 'e4', 'e5'] } } });
  await comments.ask(id, { session: 's1', to: 's3', request: { text: '没送到的请求' } }).catch((error) => error); // 没送到、存了请求原文
  await comments.ask(id, { session: 's1', request: { text: '第二次问' } });
  accepted('记下 s1 上次打开', await boardsSvc('/remember', { session: 's1', path: FILE }));
  accepted('记下 s2 上次打开', await boardsSvc('/remember', { session: 's2', path: 'docs/other.board.json' }));

  // ---- 预期、关闭、复制 ----
  await buffer.flush(id);
  const read = await readAll(env);
  await buffer.close();
  if (read.boardsLast.s1.body.path !== FILE || read.boardsLast.s2.body.path !== 'docs/other.board.json') throw new Error(`「上次打开」没记下：${JSON.stringify(read.boardsLast)}`);
  const head = read.versions.current;
  if (head < 55 || !(await readdir(join(state, 'files', id, 'snapshots'))).includes('50.json')) throw new Error(`样本里没有第 50 版快照（版本到 ${head}）`);
  const ops = await readFile(join(state, 'files', id, 'ops.jsonl'), 'utf8');
  const rows = ops.split('\n').filter(Boolean);
  if (!rows.some((row) => row.includes('"$blob"')) || !rows.some((row) => !row.includes('"$blob"') && JSON.parse(row).blobs === 1)) throw new Error('ops.jsonl 里要有带和不带 blob 引用的行');
  for (const actor of ['person', 'agent', 'external']) if (!rows.some((row) => JSON.parse(row).actor === actor && JSON.parse(row).v !== undefined)) throw new Error(`没有 ${actor} 的版本`);
  if (!rows.some((row) => JSON.parse(row).restoredFrom !== undefined)) throw new Error('没有恢复的版本');
  if (!(await readFile(join(state, 'files', id, 'deliveries.jsonl'), 'utf8')).includes('"result":"not_told"')) throw new Error('投递记录里没有没送到的');

  await mkdir(join(out, 'workspace'), { recursive: true });
  await cp(join(state, 'files', id), join(out, 'state', 'files', id), { recursive: true });
  await cp(join(state, 'last'), join(out, 'state', 'last'), { recursive: true });
  await cp(board, join(out, 'workspace', FILE));
  // 位置字段：meta.json 的 checkout、last/*.json 的 checkout（别的字节不动）。
  const place = async (path, replacer) => {
    const text = await readFile(path, 'utf8');
    const next = replacer(text);
    if (next === text) throw new Error(`${path} 里没有要换的 checkout`);
    await writeFile(path, next);
  };
  const quoted = JSON.stringify(workspace).slice(1, -1);
  await place(join(out, 'state', 'files', id, 'meta.json'), (text) => text.replace(`"checkout": "${quoted}"`, `"checkout": "${PLACEHOLDER}"`));
  for (const name of await readdir(join(out, 'state', 'last'))) await place(join(out, 'state', 'last', name), (text) => text.replace(`"checkout":"${quoted}"`, `"checkout":"${PLACEHOLDER}"`));

  // 清单：样本里每个文件的 sha256，测试先核对，防止被手改。
  const files = await walk(out);
  const manifest = Object.fromEntries(await Promise.all(files.map(async (name) => [name, sha256(await readFile(join(out, name)))])));
  const generated = { commit, pluginVersion: version, fileId: id, head };

  // 写入的预期：在临时目录里再载入一次，跑 restoreAll（不动已经复制好的样本）。
  advance(MINUTE);
  const again = await startEnv({ lib, workspace, state, threads, tell });
  const restore = normalize(await restoreAll(again));
  await again.buffer.close();

  // 样本里不能有本机的东西。
  const leaks = [workspace, root, tmpdir(), homedir(), userInfo().username, '/private/var/', '/var/folders/'].filter((value) => value.length > 3);
  for (const name of files) {
    const text = await readFile(join(out, name), 'utf8');
    for (const leak of leaks) if (text.includes(leak)) throw new Error(`样本文件 ${name} 里有本机的东西：${leak}`);
  }
  const expectedText = JSON.stringify({ read, restore }, null, 2) + '\n';
  for (const leak of leaks) if (expectedText.includes(leak)) throw new Error(`expected.json 里有本机的东西：${leak}`);
  await writeFile(join(out, 'expected.json'), expectedText);
  await writeFile(join(out, 'manifest.json'), JSON.stringify({ generated, files: manifest }, null, 2) + '\n');
  await writeFile(join(out, 'README.md'), readme(generated));
  // 都成功了才换：旧的先挪开，新的就位后再删旧的。
  await checkTarget();
  const old = `${target}.old-${randomBytes(4).toString('hex')}`;
  const existed = await rename(target, old).then(() => true, (error) => (error.code === 'ENOENT' ? false : Promise.reject(error)));
  await rename(out, target);
  if (existed) await rm(old, { recursive: true, force: true });
  console.log(`样本写进 ${target}：${commit.slice(0, 7)}，版本 ${head}，${files.length} 个文件，文件编号 ${id}`);
} finally {
  globalThis.Date = RealDate;
  await rm(out, { recursive: true, force: true }); // 暂存目录：成功时已经挪走，失败时清掉
  await rm(root, { recursive: true, force: true });
}
