// 传输测试的服务（coda.serve 的 transport，视图里是 coda-view://service/transport/…）：只在诊断面板点「传输测试」时用（view/host/transport.mjs），
// 量平台把服务的回答交给页面的时序（docs/coda-issues/7-mac-stream-large-write-tail-held.md）。正文是随机 base64，压不小。
//   GET /stream?first=<字节>&big=<字节>&after=<毫秒>&flush=1&heartbeat=<毫秒>   按行 JSON 的流（application/x-ndjson），每行一块：
//       第一行：first 为 0 时是 {"type":"ping"}，否则是一行共 first 字节（含换行）的载荷 {"type":"payload","data":"…"}；
//       big 不为 0 时，after 毫秒后写一行共 big 字节的载荷，flush=1 时随后按事件流同样的调度（service.mjs 的 flushScheduler，另排 setTimeout(0)）
//       写一行 ping（冲刷块）；heartbeat 不为 0 时每隔这么久写一行 ping。
//       调用方断开、或 MAX_MS 到了就结束。
//   GET /json?bytes=<字节>   一次答完的 JSON（application/json）：{"data":"…"}，正文共 bytes 字节。
import { randomBytes } from 'node:crypto';
import { BufferError } from './errors.mjs';
import { failure, flushScheduler, json } from './service.mjs';

const MAX_BYTES = 1024 * 1024;
const MAX_WAIT_MS = 60_000;
/** 一条流最长开这么久（视图每项最多等 40 秒）。 */
export const MAX_MS = 45_000;

const PING = '{"type":"ping"}\n';
const encoder = new TextEncoder();

/** `length` 个随机 base64 字符。 */
const noise = (length) => randomBytes(Math.ceil((length * 3) / 4) + 3).toString('base64').slice(0, length);
/** 一行共 `bytes` 字节（含换行）的载荷。 */
export const payloadLine = (bytes) => {
  const shell = '{"type":"payload","data":""}\n';
  return `{"type":"payload","data":"${noise(Math.max(0, bytes - shell.length))}"}\n`;
};

function number(url, name, max) {
  const raw = url.searchParams.get(name);
  const value = raw === null ? 0 : Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > max) throw new BufferError('invalid', `${name} 应为 0～${max} 的整数`);
  return value;
}

function stream(url, signal) {
  const first = number(url, 'first', MAX_BYTES);
  const big = number(url, 'big', MAX_BYTES);
  const after = number(url, 'after', MAX_WAIT_MS);
  const heartbeat = number(url, 'heartbeat', MAX_WAIT_MS);
  const flush = url.searchParams.get('flush') === '1';
  const timers = [];
  let stopped = false;
  let flusher = null;
  const stop = () => {
    stopped = true;
    flusher?.stop();
    for (const timer of timers) clearTimeout(timer); // Node 里 clearTimeout 也停 setInterval
  };
  const body = new ReadableStream({
    start(controller) {
      const write = (line) => stopped || controller.enqueue(encoder.encode(line));
      const end = () => {
        if (stopped) return;
        stop();
        controller.close();
      };
      flusher = flushScheduler(() => write(PING));
      write(first === 0 ? PING : payloadLine(first));
      if (big > 0) {
        timers.push(setTimeout(() => {
          write(payloadLine(big));
          if (flush) flusher.schedule();
        }, after));
      }
      if (heartbeat > 0) timers.push(setInterval(() => write(PING), heartbeat));
      timers.push(setTimeout(end, MAX_MS));
      signal.addEventListener('abort', () => {
        if (stopped) return;
        stop();
        controller.error(signal.reason);
      }, { once: true });
    },
    cancel: stop,
  });
  return new Response(body, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}

export function transportHandler() {
  return async (request, { signal }) => {
    const url = new URL(request.url);
    try {
      if (request.method === 'GET' && url.pathname === '/stream') return stream(url, signal);
      if (request.method === 'GET' && url.pathname === '/json') {
        const bytes = number(url, 'bytes', MAX_BYTES);
        return json({ data: noise(Math.max(0, bytes - '{"data":""}'.length)) });
      }
      throw new BufferError('not_found', '没有这个地址');
    } catch (error) {
      return failure(error);
    }
  };
}
