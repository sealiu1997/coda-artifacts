// 视图的启动顺序：记下平台原本的表现并垫上（shims）→ 外壳 → 入口：这个会话上次打开过白板就直接打开它，否则（或打不开）选一个，
// 交给模块打开（files 服务的 /open），经请求取它的快照（事件流随后在后台连，启动不等它），记下「上次打开」（不等它）；Worker 脚本和编辑器入口一开始就去取，和这些并行
// → 外壳接上发给哪个会话、送达状态 → 装 window.openartifacts（capabilities/，db 接模块的缓冲层，comments 接模块里的批注，history 接模块的版本）→ 加载 OA 编辑器。
// 每一步（含入口的列出、新建示例、清掉上次打开）经 startup.mjs 记录、限时：某一步过了上限，外壳写明它已等多久、给「重新载入」「关掉视图」，
// 自动存一份诊断，这一步照常等，回答到了就接着装完；启动出错才停下。
// 编辑器产物（view/editor/）不改：这里读它的 index.html，按里面引用的脚本和样式加载，换产物不用改入口。
import { connectComments } from './capabilities/comments.mjs';
import { createCapabilities, resendAsk } from './capabilities/index.mjs';
import { connectDb } from './capabilities/db.mjs';
import { connectHistory } from './capabilities/history.mjs';
import { chooseBoard } from './entry.mjs';
import { installRuntime } from './runtime.mjs';
import { call } from './service.mjs';
import { mountShell } from './shell.mjs';
import { installShims, installWorkers } from './shims.mjs';
import { startup } from './startup.mjs';

const trace = window.__codaArtifacts;
const EDITOR = './editor/index.html';
const WORKERS = './editor/workers.json';

/** 相对 view/ 的路径 → 地址。 */
const resolve = (path) => new URL(path, new URL('../', import.meta.url)).href;

/** 按编辑器入口（`page`：它的 HTML）加载样式表和 <script type="module">，等脚本都载入完。 */
async function loadEditor(page) {
  const entry = resolve(EDITOR);
  const html = await page;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  for (const link of parsed.querySelectorAll('link[rel="stylesheet"][href]')) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.crossOrigin = '';
    style.href = new URL(link.getAttribute('href'), entry).href;
    document.head.append(style);
  }
  const loaded = [];
  for (const script of parsed.querySelectorAll('script[type="module"][src]')) {
    const module = document.createElement('script');
    module.type = 'module';
    module.crossOrigin = '';
    module.src = new URL(script.getAttribute('src'), entry).href;
    loaded.push(new Promise((done, failed) => {
      module.onload = done;
      module.onerror = () => failed(new Error(`编辑器脚本载入失败：${module.src}`));
    }));
    document.head.append(module);
  }
  trace.marks.editorLoading = performance.now();
  await Promise.all(loaded);
}

/** 编辑器挂上了：#root 里有了子元素。 */
const editorMounted = () => new Promise((done) => {
  const root = document.getElementById('root');
  const observer = new MutationObserver(() => check());
  const check = () => {
    if (root.childElementCount === 0) return;
    observer.disconnect();
    done();
  };
  observer.observe(root, { childList: true });
  check();
});

let shell = null;
const boot = startup({
  trace,
  onSlow: (step) => shell?.slow(step),
  onLate: (step) => shell?.late(step),
  onStop: (stopped) => shell?.stop(stopped),
  onDone: () => shell?.done(),
});
try {
  await boot.step('shims', () => installShims(trace));
  const session = window.coda?.session;
  // 外壳先装：后面哪一步慢了、出错了，它写明在哪，「⋯」里的诊断仍能打开、报告原因。
  shell = await boot.step('shell', () => mountShell({ trace, session }));
  // 编辑器入口和 Worker 脚本不依赖打开哪块白板：先去取。停在入口时它们失败也不算没人接，到用的时候照样抛。
  const editorPage = fetch(resolve(EDITOR)).then((response) => response.text());
  editorPage.catch(() => {});
  const workers = boot.step('workers', () => installWorkers(trace, resolve(WORKERS)));
  workers.catch(() => {});
  const last = session ? (await boot.step('last', () => call('boards/last', { session })).catch(() => ({ path: null }))).path : null;
  let remembered = Promise.resolve();
  const { meta, db, comments, history } = await chooseBoard({
    session,
    last,
    step: boot.step,
    forget: () => boot.step('forget', () => call('boards/forget', { session })),
    async open(path) {
      const meta = await boot.step('open', () => call('files/open', { session, path }));
      // 批注、版本跟着 db 交来的事件：取到的快照（启动、续不上时经请求取）和事件流里的 comments 事件到了就重新列出批注，
      // 有改动就通知版本面板重新列出。批注发给外壳里选定的会话，发完刷新送达状态。
      const comments = connectComments({ id: meta.id, session, target: shell.target });
      const history = connectHistory({ id: meta.id, session });
      const report = (event) => {
        comments.take(event);
        history.take(event);
        shell.report(event);
      };
      // 只等请求来的快照，不等事件流。启动出错停下时事件流随 signal 断开。
      const db = await boot.step('snapshot', () => connectDb({ id: meta.id, session, report, signal: boot.signal }));
      // 记不下只是下次要从入口选，所以不等它；「换一个白板」等它落定再清（外壳的 setFile）。
      remembered = boot.track('remember', call('boards/remember', { session, id: meta.id }));
      return { meta, comments, history, db };
    },
  });
  boot.chosen(); // 入口里还没回答的列出白板等不再等
  shell.setFile(meta.path, remembered);
  shell.setSessions(() => call('boards/sessions', { session, id: meta.id }));
  trace.sync = db.sync;
  trace.board = { name: meta.path, ids: db.initial.documents.filter((doc) => doc.path.startsWith('elements/')).map((doc) => doc.path.slice('elements/'.length)) };
  await workers;
  await boot.step('runtime', () => {
    const capabilities = createCapabilities({ db: db.capability, comments: comments.capability, history: history.capability, id: meta.id, session, target: shell.target });
    shell.setDeliveries({
      load: () => call(`files/files/${meta.id}/deliveries`),
      resend: (row) => (row.thread ? comments.capability.sendToAgent(row.thread) : resendAsk({ id: meta.id, session, to: shell.target(), delivery: row.delivery })),
      labelOf: (thread) => comments.label(thread),
      agents: () => comments.agents(),
    });
    installRuntime(capabilities);
  });
  await boot.step('editor-load', () => loadEditor(editorPage));
  await boot.step('editor', editorMounted);
  boot.done();
} catch (error) {
  boot.fail(error);
}
