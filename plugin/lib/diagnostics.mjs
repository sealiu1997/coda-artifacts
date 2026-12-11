// 诊断结果落盘：插件状态目录下 diagnostics/<设备>-<时间>.json。
// 设备类型只认白名单（视图报的 platform：mac、ios→iphone），文件名里的时间由模块生成，视图传来的任何内容都不进路径。
// 先写临时文件再改名（files.mjs 的 writeAtomic）：别人读诊断目录时读不到半份文件。
// 启动慢了、出错了自动存的报告会一次次补全：调用方给出上次写到的 `file` 就覆盖它，同一次启动只有一个文件。
// 自动存的第一次（auto 为真、没给 file）在设备加时间后面加一段随机后缀：同一毫秒里两次启动各存各的，不会互相覆盖。手动诊断的命名不变。
// 传输测试的结果（meta.kind 为 transport）文件名带 -transport。
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from './files.mjs';

const DEVICES = { mac: 'mac', ios: 'iphone' };

/** 写一份报告，回答写到的绝对路径。`file`：覆盖这个文件（本模块之前回答的路径）；`auto`：自动存的；`now` 只给测试用。 */
export async function saveDiagnostics(stateDir, report, { file = null, auto = false, now = new Date() } = {}) {
  const device = DEVICES[report?.meta?.platform] ?? 'unknown';
  const dir = join(stateDir, 'diagnostics');
  await mkdir(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const kind = report?.meta?.kind === 'transport' ? '-transport' : '';
  const path = file ?? join(dir, `${device}-${stamp}${kind}${auto ? `-${randomBytes(4).toString('hex')}` : ''}.json`);
  await writeAtomic(path, JSON.stringify({ device, savedAt: now.toISOString(), ...report }, null, 2) + '\n');
  return path;
}
