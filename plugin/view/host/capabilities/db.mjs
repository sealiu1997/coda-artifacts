// db 能力：接插件模块的缓冲层（docs/module-api.md），语义照 OA 契约（runtime/src/capabilities.ts 的 DbCapability）。
// - 读（get、list、listing）：每次取模块的快照（files 服务的 /files/<编号>/snapshot），带它的 epoch、seq；同时进行的读共用一次请求。
// - 写：整批交给模块（/files/<编号>/write），回执带 epoch、seq 和写后的文档（模块合并、规整后的样子）。
//   update 不带 ifMatch：人的改动按字段合并，后写的赢（agent 刚改过同一个文档也不拒绝人的改动）；
//   board/meta 的 order 由模块和它现在的合并（别人刚加的元素留在原来的位置）。改的文档已经不在时模块以 missing_document 拒绝，
//   这里转成契约的 not_found，编辑器据此认作被删了。
//   set、delete 照旧：每个路径第一条带 ifMatch（这一页知道的模块里这个文档的哈希，来自快照、事件、回执，按 seq 只往前走；没见过的路径不带）。
//   模块按 ifMatch 拒绝时按契约以 conflict 失败（带 paths），同时记下模块现在的哈希，编辑器重试时就对得上。
// - 写入编号：每批带一个 writeId。结果不明（没收到回答、回执正文读不出，或模块回答 unavailable：可能已经写进去了，只是回执丢了）时，原样重发同一批（同一编号、同样的 ifMatch）；
//   模块认出编号就交回原来的回执，不再执行，不会把这批的旧值盖到之后别人的改动上。别的失败（平台拒收等）照常交给编辑器。
//   各批依次发：前一批有了回答（或放弃了），后一批才发（它的 ifMatch 按那时知道的哈希算）。
// - 重试只归编辑器管：这里只负责在时限内把结果不明的同一批送到。每次请求最多等 WRITE_ATTEMPT_MS，不回答就中止、重发同一批，不堵住后面的写；
//   一批从交到这里（排队的时间也算）起 WRITE_LIMIT_MS 还没送到，就中止在途的请求、不再重发，以 unavailable 失败，交给编辑器稍后重试（新的一批、新的编号）。
//   这个总时限短于编辑器自己等一批的 60 秒（OA 的 STUCK_WRITE_TIMEOUT_MS）：编辑器放弃之前这里已经停手，不会有两套重发叠在一起。
//   模块在中止之前已经收到的请求照常执行（中止只是不再等它的回答）。
// - 快照只走请求，事件流不带快照。启动和「事件流续不上」共用一个例程（resync）：取 /snapshot，记下位置和哈希，
//   照原来事件流里的快照那样交给外壳（report 一条 snapshot：批注、版本、保存状态都从它起），不是启动那一份时告诉编辑器重读（契约的 resync，changes 为空）；
//   再按 since=<seq>&epoch=<epoch> 连事件流。启动只等这份快照，不等事件流；事件流连不上照常退避重连。
// - 订阅：模块的事件流（/files/<编号>/events），按行 JSON，先来一个 ping。别人的 change 交给 onChange（自己的按 origin 认出，不回声），
//   status、conflict、saved 等交给外壳（report）。
// - 断线自动重连：带上最后的位置（seq、epoch），模块补发缺的事件；续不上时模块发一条 reset，这里断开这条流、跑上面的例程。
//   这时的重取有截止（STALL_MS），超时、关了就中止请求，当断线退避重试。断开（含第一次连就失败）都告诉外壳（connection: false）。
//   刚取完快照又马上收到 reset（例如纪元一直在变）时按 RETRY_MS 退避，不来回重取。每条事件按 seq 只处理一次，不重复也不丢。
// - 每条事件流连接记下时序（sync.connections：fetch 开始、回答头、前 20 块各自的到达时间和累计字节数），诊断报告带上。
// - 模块自己回答 not_found（文件被删了、模块重启后不认这个编号；重连或重取快照时）：再试也一样，就不再重连，交给外壳一条 gone（带原因），
//   由人选「重新打开」或「换一个白板」。不给编辑器发任何事件，它手里的元素照旧；之后的写不再发给模块，在这里就以 unavailable 失败，不会被当成删了。
import { ArtifactError } from '../errors.mjs';
import { SERVICE, ServiceError, call, failureOf } from '../service.mjs';

// 重连、重发的等待（毫秒），连续失败时逐次加长。
const RETRY_MS = [250, 500, 1000, 2000, 5000];
// 模块每 10 秒发一次心跳；这么久一个字节都没收到，就当连接断了，主动重连。后台重取快照这么久没回答也当断了。
const STALL_MS = 75_000;
// 写入：每次请求最多等这么久；一批从交来起这么久还没送到就放弃，交给编辑器重试（要短于编辑器的 60 秒，见文件头）。
const WRITE_ATTEMPT_MS = 10_000;
const WRITE_LIMIT_MS = 45_000;
// 每条连接记下前几块的到达时间；最多留最近几条连接。
const TRACE_CHUNKS = 20;
const TRACE_CONNECTIONS = 50;
// 模块的错误码 → 编辑器认识的码。conflict、invalid 同名；too_many_elements 是这批本身写不进，当 invalid（编辑器把它搁置，不反复重试）；
// 其余是暂时读写不了，当 unavailable（编辑器稍后重试）。模块的 not_found 说的是文件或编号（如模块重启、文件被删），不是文档：
// 照原样交给编辑器的话，它会把这次 update 的元素当成被别人删了、从画面上去掉，所以也当 unavailable。
// missing_document 是 update 的文档已经不在了：照契约当 not_found（编辑器认作被删）。
const CODES = { conflict: 'conflict', invalid: 'invalid', too_many_elements: 'invalid', missing_document: 'not_found' };

const collectionOf = (path) => path.slice(0, path.lastIndexOf('/'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 连上模块里的一个文件（`id` 是 /open 回答的文件编号）：经请求取到快照就回答（取不到就以失败结束），事件流随后在后台连。
 * `report(event)`：取到的快照（{ type: 'snapshot', …/snapshot 的回答 }）、事件流里模块的事件（change、status、conflict、saved 等），
 * 以及这一页自己的 write-start、write-end（带 receipt）、write-failed（带 error、这批写的 paths，parked 为真表示编辑器把它们搁置、不再重试）、
 * connection、gone（不再重连，带 error），外壳据此显示保存状态和提示。
 * 回答 { capability, initial, sync, close }：capability 交给运行时；initial 是启动时取到的快照；sync 是同步的状态（诊断和测试台读它）：
 * snapshots 是经请求取到的快照份数，events 是事件流里收到的事件条数（不含 ping、reset），resets 是收到 reset 的次数，connections 是各条连接的时序；
 * `stallMs`：事件流这么久没有字节、后台重取快照这么久没回答就当断了（默认 STALL_MS，单元测试用短值）。
 * `attemptMs`、`limitMs`：写入每次请求的时限、一批的总时限（默认 WRITE_ATTEMPT_MS、WRITE_LIMIT_MS，单元测试用短值）。
 * close() 停掉事件流和后台重取、不再重连（单元测试用；视图里页面关了它就停了）。`signal` 中止时也一样（启动停下时，startup.mjs）：
 * 还没取到快照就以失败结束，迟到的快照和事件都不再交出去；关了之后的写不再发给模块，以 unavailable 失败。
 */
export async function connectDb({ id, session, report, signal, stallMs = STALL_MS, attemptMs = WRITE_ATTEMPT_MS, limitMs = WRITE_LIMIT_MS }) {
  // 这一页的写的标记，重连后不变。视图不是安全上下文，没有 crypto.randomUUID。
  const origin = `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const base = `files/files/${id}`; // files 服务里的 /files/<编号>
  const listeners = new Set();
  const sync = { connected: false, position: null, events: 0, reconnects: 0, snapshots: 0, resets: 0, error: null, gone: null, connections: [] };
  let closed = false;
  let current = null; // 这一次连接的 AbortController
  let hashEpoch = null;
  const hashes = new Map(); // 路径 → { hash, seq }：模块里这个文档的哈希（null：不存在）
  let batches = 0; // 这一页发过的批数，写入编号是 `${origin}-${batches}`
  let sending = Promise.resolve(); // 排在最后的一批写

  const remember = (epoch, seq, entries) => {
    if (epoch !== hashEpoch) {
      hashEpoch = epoch;
      hashes.clear();
    }
    for (const [path, hash] of entries) if (!(hashes.get(path)?.seq > seq)) hashes.set(path, { hash, seq });
  };
  const rememberSnapshot = (snapshot) => remember(snapshot.epoch, snapshot.seq, snapshot.documents.map((doc) => [doc.path, doc.sha256]));

  // 只有一个「当前」快照请求（reading），同时进行的读共用它。给了 `signal`（事件流续不上后的后台重取，带截止，关了也中止）
  // 就换掉在途的：中止旧请求，另发一次，之后的读共用新的这次、跟着它成败。被换掉的请求哪怕回答已经到了，也不记哈希、不交出去，
  // 以 unavailable 结束（编辑器按契约重试）。
  let reading = null; // { promise, abort }
  const snapshot = (signal) => {
    if (reading && !signal) return reading.promise;
    reading?.abort.abort(new Error('换成了新的取快照'));
    const abort = new AbortController();
    signal?.addEventListener('abort', () => abort.abort(signal.reason), { once: true });
    const mine = { abort };
    mine.promise = call(`${base}/snapshot`, undefined, { signal: abort.signal }).then((value) => {
      if (reading !== mine) throw new ServiceError('unavailable', '这次取快照已被新的换掉');
      rememberSnapshot(value);
      return value;
    }).finally(() => {
      if (reading === mine) reading = null;
    });
    reading = mine;
    return mine.promise;
  };
  const artifactError = (error) => new ArtifactError(CODES[error.code] ?? 'unavailable', error.message, error.paths);
  const listing = async (collection) => {
    const { epoch, seq, documents } = await snapshot().catch((error) => Promise.reject(artifactError(error)));
    return { epoch, seq, documents: documents.filter((doc) => collectionOf(doc.path) === collection).map(({ path, data }) => ({ path, data })) };
  };

  // ---- 取快照、事件流 ----

  let initialSnapshot = null;
  let told = true; // 外壳现在以为连着：它一开始就当连着（save-state），所以第一次连事件流就失败也要报断开

  // 例程的前半：经请求取快照，记下位置和哈希，照原来事件流里的快照那样交出去。不是启动那一份时告诉编辑器从这里重读。
  // 启动那一次不设截止（慢了由 startup.mjs 提示）；后台重取（`background`）STALL_MS 没回答、或关了，就中止这次请求、以失败结束，走断线退避。
  async function resync(background = false) {
    let value;
    if (background) {
      const abort = (current = new AbortController());
      const timer = setTimeout(() => abort.abort(new Error(`取快照 ${stallMs / 1000} 秒没有回答`)), stallMs);
      try {
        value = await snapshot(abort.signal);
      } finally {
        clearTimeout(timer);
      }
    } else {
      value = await snapshot();
    }
    if (closed) throw new ServiceError('unavailable', '已停止同步：事件流关了');
    const event = { type: 'snapshot', ...value };
    sync.position = { epoch: value.epoch, seq: value.seq };
    sync.snapshots += 1;
    if (initialSnapshot === null) initialSnapshot = event;
    else for (const listener of listeners) listener({ changes: {}, resync: true, epoch: value.epoch, seq: value.seq });
    report(event);
  }

  // 一条事件：交给编辑器、外壳。回答 'reset'（模块说续不上）或 null。
  function handle(event) {
    if (event.type === 'ping') return null;
    if (event.type === 'reset') {
      sync.resets += 1;
      return 'reset';
    }
    const position = sync.position;
    // 补发和已收到的重叠（不该发生）：同一条不处理第二次。
    if (position && event.epoch === position.epoch && event.seq <= position.seq) return null;
    sync.position = { epoch: event.epoch, seq: event.seq };
    sync.events += 1;
    if (event.type === 'change') {
      remember(event.epoch, event.seq, Object.entries(event.hashes));
      if (event.origin !== origin) {
        const change = { changes: event.changes, epoch: event.epoch, seq: event.seq, ...(event.actor === 'agent' ? { author: 'agent' } : {}) };
        for (const listener of listeners) listener(change);
      }
    }
    report(event);
    return null;
  }

  // 连一次事件流，读到它结束、出错或收到 reset。回答 'reset' 或 null（流结束），出错时抛出。时序记进 sync.connections。
  async function listen() {
    const at = sync.position;
    const query = at ? `?since=${at.seq}&epoch=${encodeURIComponent(at.epoch)}` : '';
    const abort = (current = new AbortController());
    const trace = { start: Math.round(performance.now()), query, headers: null, status: null, chunks: [], count: 0, bytes: 0, end: null, reset: false, error: null };
    sync.connections.push(trace);
    if (sync.connections.length > TRACE_CONNECTIONS) sync.connections.shift();
    let stall;
    const arm = () => {
      clearTimeout(stall);
      stall = setTimeout(() => abort.abort(), stallMs);
    };
    try {
      arm();
      const response = await fetch(`${SERVICE}${base}/events${query}`, { signal: abort.signal });
      trace.headers = Math.round(performance.now());
      trace.status = response.status;
      if (closed) throw new ServiceError('unavailable', '已停止同步：事件流关了'); // 回答到之前就关了：什么都不再交出去
      if (!response.ok) throw await failureOf(response);
      sync.connected = true;
      sync.error = null;
      told = true;
      report({ type: 'connection', connected: true });
      // 读原始字节（要记字节数），自己解码。
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let rest = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (closed) throw new ServiceError('unavailable', '已停止同步：事件流关了');
        if (done) return null;
        arm();
        trace.count += 1;
        trace.bytes += value.byteLength;
        if (trace.chunks.length < TRACE_CHUNKS) trace.chunks.push({ at: Math.round(performance.now()), bytes: trace.bytes });
        const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          if (line && handle(JSON.parse(line)) === 'reset') {
            trace.reset = true;
            abort.abort(); // 这条流之后的事件不要了：从重取的快照接着连
            return 'reset';
          }
        }
      }
    } catch (error) {
      trace.error = error?.message ?? String(error);
      throw error;
    } finally {
      trace.end = Math.round(performance.now());
      clearTimeout(stall);
    }
  }

  async function stream() {
    // fresh：这次连接紧跟在取快照之后（启动那一份也算）。这样的连接收到 reset 就是「刚取完又续不上」，按 resets 退避。
    for (let failures = 0, resets = 0, fresh = true; !closed; ) {
      let failure = null;
      let outcome = null;
      try {
        if (!sync.position) {
          await resync(true);
          fresh = true;
        }
        outcome = await listen();
        if (outcome === null) sync.error = '事件流结束了';
      } catch (error) {
        failure = error;
        sync.error = error?.message ?? String(error);
      }
      const was = sync.connected;
      sync.connected = false;
      if (closed) return; // 关了（含启动停下）：什么都不再交出去
      // 断开了要告诉外壳（第一次连就失败也报；reset 后马上重取不算断开，重取失败了才报）。
      const disconnected = () => {
        if (!told) return;
        told = false;
        report({ type: 'connection', connected: false });
      };
      // 模块回答的 not_found（不是没带正文的 404，那种 failureOf 当 unavailable）：文件或编号没了，不再重连。
      if (failure instanceof ServiceError && failure.code === 'not_found') {
        disconnected();
        sync.gone = failure.message;
        report({ type: 'gone', error: failure });
        return;
      }
      if (outcome === 'reset') {
        // 续不上：丢掉位置，下一轮重取快照再连（不算断线，不报 connection）。刚取完快照就又续不上的，等一等再取。
        sync.position = null;
        if (fresh) await sleep(RETRY_MS[Math.min(resets++, RETRY_MS.length - 1)]);
        else resets = 0;
        fresh = false;
        continue;
      }
      disconnected();
      if (was) failures = 0; // 这次连上过：从头退避
      await sleep(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      failures += 1;
      sync.reconnects += 1;
      fresh = false;
    }
  }

  const close = () => {
    closed = true;
    current?.abort();
  };
  signal?.addEventListener('abort', close, { once: true });
  if (signal?.aborted) close();
  await resync();
  stream();

  // 发一批写；结果不明就原样重发，直到模块回答，或过了 `deadline`（页面时钟）：那时中止在途的请求、不再重发，以 unavailable 失败。
  // 每次请求最多等 attemptMs。已经不再同步（gone）、或关了（含启动停下）就不发。
  async function deliver(body, deadline) {
    const giveUp = () => new ServiceError('unavailable', `${limitMs / 1000} 秒内没送到`);
    for (let failures = 0; ; failures += 1) {
      if (sync.gone) throw new ServiceError('unavailable', `已停止同步：${sync.gone}`);
      if (closed) throw new ServiceError('unavailable', '已停止同步：事件流关了');
      const left = deadline - performance.now();
      if (left <= 0) throw giveUp();
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(new Error(`${Math.round(Math.min(attemptMs, left)) / 1000} 秒没有回答`)), Math.min(attemptMs, left));
      try {
        return await call(`${base}/write`, body, { signal: abort.signal });
      } catch (error) {
        if (!error.unknown || closed) throw error;
        const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
        if (performance.now() + wait >= deadline) throw giveUp();
        await sleep(wait);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  async function send(writes, deadline) {
    const seen = new Set();
    const body = writes.map((write) => {
      const known = hashes.get(write.path);
      const firstOfPath = !seen.has(write.path);
      seen.add(write.path);
      return firstOfPath && write.op !== 'update' && known !== undefined && !('ifMatch' in write) ? { ...write, ifMatch: known.hash } : write;
    });
    batches += 1;
    report({ type: 'write-start' });
    let receipt;
    try {
      receipt = await deliver({ writes: body, session, origin, writeId: `${origin}-${batches}` }, deadline);
    } catch (error) {
      // ifMatch 不符：记下模块现在的哈希（事件随后也会到），编辑器重试时就对得上。
      if (error.code === 'conflict') for (const { path, actual } of error.paths ?? []) hashes.set(path, { hash: actual, seq: hashes.get(path)?.seq ?? -1 });
      const refusal = artifactError(error);
      // invalid 的改动编辑器搁置、不再重试：外壳按路径一直提示，直到同一路径写成功。
      report({ type: 'write-failed', error, paths: [...seen], parked: refusal.code === 'invalid' });
      throw refusal;
    }
    remember(receipt.epoch, receipt.seq, Object.entries(receipt.hashes));
    report({ type: 'write-end', receipt });
    return { epoch: receipt.epoch, seq: receipt.seq, documents: receipt.documents };
  }

  const capability = {
    async get(path) {
      const { documents } = await snapshot().catch((error) => Promise.reject(artifactError(error)));
      return documents.find((doc) => doc.path === path)?.data ?? null;
    },
    list: async (collection) => (await listing(collection)).documents,
    listing,
    write(writes) {
      const deadline = performance.now() + limitMs; // 编辑器从这时起等这一批，排队的时间也算
      const turn = sending.then(() => send(writes, deadline));
      sending = turn.catch(() => {});
      return turn;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { capability, initial: initialSnapshot, sync, close };
}
