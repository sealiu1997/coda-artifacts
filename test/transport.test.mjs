// 传输测试：模块的 transport 服务（plugin/lib/transport.mjs）按参数写出的块和大小；视图的 runTransport（plugin/view/host/transport.mjs）
// 接真实的服务，几种情况都记下回答头、各块的到达时间和累计字节数、载荷到齐的时间；没到齐时记下停住时的字节数。
import assert from 'node:assert/strict';
import test from 'node:test';
import { flushScheduler } from '../plugin/lib/service.mjs';
import { transportHandler } from '../plugin/lib/transport.mjs';
import { CASES, runTransport, transportChecks } from '../plugin/view/host/transport.mjs';
import { saveDiagnostics } from '../plugin/lib/diagnostics.mjs';
import { request, tempDir } from './support/mock-coda.mjs';

const SERVICE = 'coda-view://service/';

test('服务：流按参数写出（第一行、大块、冲刷块；心跳另开一条流测），每行一块、正文是压不小的随机 base64；JSON 一次答完；断开后不再写', async () => {
  const handler = transportHandler();
  // 读一条流的前 count 块，记下各块的到达时间和大小。大块和心跳分两条流测：两个计时器谁先触发不定（机器忙时进程会被挂起），每条流的断言只依赖一条计时链。
  const read = async (path, count) => {
    const controller = new AbortController();
    const started = Date.now();
    const response = await request(handler, 'GET', path, undefined, { signal: controller.signal });
    assert.equal(response.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
    const reader = response.body.getReader();
    const chunks = [];
    while (chunks.length < count) {
      const { value } = await reader.read();
      chunks.push({ ms: Date.now() - started, bytes: value.byteLength });
    }
    return { controller, reader, chunks };
  };

  // ping（16 字节），50 毫秒后的大块（正好 4096 字节，含换行），随后的冲刷块 ping（和事件流一样另排 setTimeout(0)）。
  const payload = await read('/stream?first=0&big=4096&after=50&flush=1', 3);
  assert.deepEqual(payload.chunks.map((chunk) => chunk.bytes), [16, 4096, 16]);
  assert.ok(payload.chunks[1].ms >= 45, `大块 ${payload.chunks[1].ms} 毫秒到`);
  payload.controller.abort();
  await assert.rejects(payload.reader.read());

  // 只开心跳：开头的 ping 之后每 40 毫秒一个 ping。
  const beat = await read('/stream?first=0&heartbeat=40', 4);
  assert.deepEqual(beat.chunks.map((chunk) => chunk.bytes), [16, 16, 16, 16]);
  beat.controller.abort();
  await assert.rejects(beat.reader.read());

  const stop = new AbortController();
  const big = await request(handler, 'GET', '/stream?first=2048', undefined, { signal: stop.signal });
  const first = await big.body.getReader().read();
  stop.abort(); // 不然这条流要开满 MAX_MS
  const line = new TextDecoder().decode(first.value);
  assert.equal(first.value.byteLength, 2048);
  const { type, data } = JSON.parse(line);
  assert.equal(type, 'payload');
  assert.match(data, /^[A-Za-z0-9+/]+$/);
  assert.ok(new Set(data).size > 50, '随机内容');

  const json = await request(handler, 'GET', '/json?bytes=10000');
  assert.equal(json.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal((await json.text()).length, 10000);

  const bad = await request(handler, 'GET', '/stream?first=-1');
  assert.equal(bad.status, 400);
  assert.equal((await request(handler, 'GET', '/other')).status, 404);
});

test('冲刷块的调度（事件流和传输测试 b 项共用）：不在写出的同一回调里写，另排一个 setTimeout(0)；同一轮只排一个；stop 撤掉', async () => {
  let pings = 0;
  const flush = flushScheduler(() => (pings += 1));
  flush.schedule();
  flush.schedule();
  assert.equal(pings, 0, '同一回调里不写');
  await new Promise((resolve) => setTimeout(resolve)); // 靠先后不靠时长：同时长的计时器按排入的先后触发，冲刷块排在前面
  assert.equal(pings, 1);
  flush.schedule();
  flush.stop();
  await new Promise((resolve) => setTimeout(resolve, 5)); // 只用来确认没有多余的事：撤掉的冲刷块不再写
  assert.equal(pings, 1);
});

test('视图的传输测试：五种情况同时跑，记下回答头、各块到达时间和累计字节、载荷到齐的时间；没到齐时记停住的字节数', async (t) => {
  const handler = transportHandler();
  const realFetch = globalThis.fetch;
  const paths = [];
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input).slice(SERVICE.length).replace(/^transport/, '');
    paths.push(path);
    const controller = new AbortController();
    init.signal?.addEventListener('abort', () => controller.abort(init.signal.reason));
    return handler(new Request(`http://service${path}`, init), { caller: { local: true }, signal: controller.signal });
  };
  t.after(() => { globalThis.fetch = realFetch; });

  const result = await runTransport({ limitMs: 5000 });
  assert.equal(paths.length, CASES.length);
  assert.deepEqual(result.cases.map((one) => one.id), ['a', 'b', 'c', 'd', 'control']);
  for (const one of result.cases) {
    assert.equal(one.status, 200, one.id);
    assert.ok(one.headersMs !== null && one.payloadMs !== null && one.payloadMs >= one.headersMs, `${one.id}：${JSON.stringify(one)}`);
    assert.ok(one.chunks.length > 0 && one.chunks.every((chunk, i) => chunk.bytes > (one.chunks[i - 1]?.bytes ?? 0)), `${one.id} 的累计字节`);
    assert.equal(one.chunks.at(-1).bytes, one.bytes);
  }
  const byId = Object.fromEntries(result.cases.map((one) => [one.id, one]));
  assert.ok(byId.a.bytes >= 96 * 1024 && byId.a.payloadMs < 1000, '开头的大块马上到');
  assert.ok(byId.b.payloadMs >= 950 && byId.d.payloadMs >= 950, '1 秒后的大块');
  assert.ok(byId.c.bytes >= 200 * 1024);
  assert.ok(byId.control.bytes < 2048);
  const checks = transportChecks(result);
  assert.deepEqual(checks.map((one) => [one.id, one.status]), CASES.map((one) => [`transport-${one.id}`, 'info']));
  assert.match(checks[1].detail, /^载荷 \d+ 毫秒到齐；回答头 \d+ 毫秒（HTTP 200）；共 \d+ 块/);

  // 没到齐：上限内大块没来，记下「没到齐」和停住时的字节数（那时只有开头的 ping）。
  const short = await runTransport({ limitMs: 300 });
  const d = short.cases.find((one) => one.id === 'd');
  assert.deepEqual([d.payloadMs, d.error, d.bytes], [null, '0.3 秒内没到齐', 16]);
  assert.match(transportChecks(short).find((one) => one.id === 'transport-d').detail, /^0\.3 秒内没到齐：停在 16 字节；回答头 \d+ 毫秒/);
});

test('视图的传输测试：JSON 项回答不是 2xx 时记下状态码、已收字节和时序，标成失败，不算到齐', async (t) => {
  const handler = transportHandler();
  const realFetch = globalThis.fetch;
  const refused = JSON.stringify({ error: { code: 'unavailable', message: '测试里拒绝' } });
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input).slice(SERVICE.length).replace(/^transport/, '');
    if (path.startsWith('/json')) return new Response(refused, { status: 503, headers: { 'content-type': 'application/json' } });
    const controller = new AbortController();
    init.signal?.addEventListener('abort', () => controller.abort(init.signal.reason));
    return handler(new Request(`http://service${path}`, init), { caller: { local: true }, signal: controller.signal });
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const result = await runTransport({ limitMs: 3000 });
  const c = result.cases.find((one) => one.id === 'c');
  assert.deepEqual([c.status, c.failed, c.payloadMs, c.error, c.bytes], [503, true, null, 'HTTP 503', Buffer.byteLength(refused)]);
  assert.ok(c.headersMs !== null && c.endedMs !== null && c.chunks.length > 0);
  const check = transportChecks(result).find((one) => one.id === 'transport-c');
  assert.equal(check.status, 'fail');
  assert.match(check.detail, /^失败，不算到齐：HTTP 503；收到 \d+ 字节；回答头 \d+ 毫秒（HTTP 503）/);
  // 别的几项照常到齐。
  assert.deepEqual(result.cases.filter((one) => one.payloadMs !== null).map((one) => one.id), ['a', 'b', 'd', 'control']);
});

test('传输测试的报告存进 diagnostics/，文件名带 -transport', async () => {
  const state = await tempDir();
  const file = await saveDiagnostics(state, { meta: { platform: 'mac', kind: 'transport' }, checks: [] }, { now: new Date('2026-12-11T08:00:00Z') });
  assert.match(file, /diagnostics\/mac-2026-12-11T08-00-00-000Z-transport\.json$/);
});
