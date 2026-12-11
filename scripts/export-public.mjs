// 导出公开版：把某个提交的文件（去掉不公开的目录）写进一个新目录，再逐个文件检查有没有不该公开的内容。
// 用法：node scripts/export-public.mjs --out <目录> [--commit <提交，默认 HEAD>]
// - 文件从 git 取（git ls-tree 加 git cat-file），不读工作区，没提交的改动不会混进去。
// - 输出目录不存在就建；已存在且不空就拒绝，不删任何东西。
// - 只写文件内容和可执行位，不写时间戳或清单：同一提交导出两次，内容逐字节相同。
// - 检查（check）：每个文本文件逐行匹配下面的规则（含 NUL 字节的当二进制，不查）。有问题就按「文件:行号: 原因」列出全部，以退出码 1 结束；
//   导出的文件留在输出目录里，改好源头、提交后换一个空目录重新导出。
// - 已知的误报写死在 ALLOWED 里，按「文件、规则、理由」：只放过那个文件的那条规则，同一个文件里别的规则命中照样报。
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 不公开的目录，整个不导出。 */
export const EXCLUDED = ['docs/research/', 'docs/spike/device-results/'];

/** 检查的规则：id、原因、匹配一行的正则。 */
export const RULES = [
  { id: 'private-dir', reason: '指向不公开的目录（调研记录或真机原始结果）', pattern: /\bresearch\/|\bdocs\/research\b|device-results/ },
  { id: 'local-path', reason: '本机路径', pattern: /\/Users\// },
  { id: 'email', reason: '邮箱地址', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/ },
  { id: 'github-token', reason: 'GitHub 令牌', pattern: /\b(?:gh[posu]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/ },
  { id: 'npm-token', reason: 'npm 令牌', pattern: /\bnpm_[A-Za-z0-9]{30,}/ },
  { id: 'sk-key', reason: 'sk- 开头的密钥', pattern: /(?<![\w-])sk-(?:ant-)?[A-Za-z0-9_-]{20,}/ },
  { id: 'slack-token', reason: 'Slack 令牌', pattern: /\bxox[a-z]-[A-Za-z0-9-]{10,}/ },
  { id: 'aws-key', reason: 'AWS 访问密钥', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'private-key', reason: '私钥块', pattern: /BEGIN [A-Z0-9 ]*PRIVATE KEY/ },
  { id: 'bearer', reason: 'Bearer 令牌', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/ },
  { id: 'coda-token', reason: '带值的 CODA_TOKEN', pattern: /CODA_TOKEN["']?\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{8,}/ },
];

/** 已知的误报：只放过这个文件的这条规则。 */
export const ALLOWED = [
  { file: 'scripts/export-public.mjs', rule: 'private-dir', reason: '导出脚本自己要写明排除哪两个目录（EXCLUDED）' },
  { file: 'plugin/view/editor/licenses/vite.txt', rule: 'email', reason: 'Vite 及其打进产物的依赖的许可原文，作者署名带邮箱，要原样分发' },
  { file: 'plugin/view/editor/licenses/clsx.txt', rule: 'email', reason: 'clsx 的 MIT 许可原文，作者署名带邮箱，要原样分发' },
];

const isBinary = (content) => content.subarray(0, 8000).includes(0);

/**
 * 检查导出的文件。files：[{ path, content（Buffer） }]；allowed：误报清单。
 * 回 [{ file, line, rule, reason }]，按文件、行号、规则的顺序。
 */
export function check(files, allowed = ALLOWED) {
  const problems = [];
  for (const { path, content } of files) {
    if (isBinary(content)) continue;
    const rules = RULES.filter((rule) => !allowed.some((one) => one.file === path && one.rule === rule.id));
    content.toString('utf8').split('\n').forEach((text, index) => {
      for (const rule of rules) if (rule.pattern.test(text)) problems.push({ file: path, line: index + 1, rule: rule.id, reason: rule.reason });
    });
  }
  return problems;
}

/** 一条问题写成「文件:行号: 原因（规则）」。 */
export const formatProblem = ({ file, line, rule, reason }) => `${file}:${line}: ${reason}（${rule}）`;

const excluded = (path) => EXCLUDED.some((dir) => path.startsWith(dir));

/** 读出某个提交里要导出的文件：[{ path, mode, content }]，按路径排序。 */
export function readCommit(repo, commit) {
  const git = (args, input) => execFileSync('git', ['-C', repo, ...args], { input, maxBuffer: 1 << 30 });
  const sha = git(['rev-parse', '--verify', `${commit}^{commit}`]).toString().trim();
  const entries = git(['ls-tree', '-r', '-z', '--full-tree', sha]).toString('utf8').split('\0').filter(Boolean).map((line) => {
    const [meta, path] = line.split('\t');
    const [mode, type, object] = meta.split(' ');
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) throw new Error(`${path}：不支持的条目（${mode} ${type}），只导出普通文件`);
    return { path, mode, object };
  }).filter((entry) => !excluded(entry.path));
  // cat-file --batch：每个对象回「<sha> blob <大小>\n<内容>\n」。
  const out = git(['cat-file', '--batch'], entries.map((entry) => `${entry.object}\n`).join(''));
  let at = 0;
  const files = entries.map(({ path, mode }) => {
    const header = out.indexOf(0x0a, at);
    const size = Number(out.subarray(at, header).toString().split(' ')[2]);
    const content = out.subarray(header + 1, header + 1 + size);
    at = header + 1 + size + 1;
    return { path, mode, content };
  });
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { sha, files };
}

/** 导出某个提交到 out（不存在就建，已存在且不空就拒绝），回 { sha, files, problems }。 */
export async function exportTree({ repo, commit = 'HEAD', out }) {
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).length > 0) throw new Error(`${out} 已存在且不空，不导出（不会删里面的东西）`);
  const { sha, files } = readCommit(repo, commit);
  for (const { path, mode, content } of files) {
    const target = join(out, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, { mode: mode === '100755' ? 0o755 : 0o644 });
  }
  return { sha, files, problems: check(files) };
}

function parseArgs(argv) {
  const args = { commit: 'HEAD' };
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]];
    if ((name !== '--out' && name !== '--commit') || value === undefined) throw new Error('用法：node scripts/export-public.mjs --out <目录> [--commit <提交，默认 HEAD>]');
    args[name.slice(2)] = value;
  }
  if (!args.out) throw new Error('用法：node scripts/export-public.mjs --out <目录> [--commit <提交，默认 HEAD>]');
  return args;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { out, commit } = parseArgs(process.argv.slice(2));
    const repo = fileURLToPath(new URL('..', import.meta.url));
    const result = await exportTree({ repo, commit, out: resolve(out) });
    console.log(`导出 ${result.sha} 的 ${result.files.length} 个文件到 ${resolve(out)}`);
    if (result.problems.length > 0) {
      for (const problem of result.problems) console.error(formatProblem(problem));
      console.error(`检查没过：${result.problems.length} 处问题`);
      process.exitCode = 1;
    } else console.log('检查通过');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
