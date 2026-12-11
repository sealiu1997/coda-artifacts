// 公开版导出脚本（scripts/export-public.mjs）：检查函数对构造的输入报出各类问题（带文件和行号），白名单只放过列明的文件和规则，
// 在临时 git 仓库里导出：被排除的目录不在输出里、只取提交里的内容、两次导出逐字节相同、输出目录不空就拒绝、有问题时命令以非零退出码结束。
// 下面的假令牌、邮箱、本机路径都在运行时拼出来（cut 去掉中间的 |），这个文件自己导出时不会被检查报出来。
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOWED, check, EXCLUDED, exportTree, RULES } from '../scripts/export-public.mjs';

const cut = (text) => text.replaceAll('|', '');
const file = (path, lines) => ({ path, content: Buffer.from(lines.join('\n')) });
const found = (problems) => problems.map(({ file, line, rule }) => `${file}:${line}:${rule}`);

const BAD = [
  ['private-dir', `见 [调研](${EXCLUDED[0]}README.md)`],
  ['private-dir', cut('原始结果在 [这里](../resea|rch/platform/)')],
  ['private-dir', cut('见 `spike/device-res|ults/mac.json`')],
  ['local-path', cut('读的是 /Us|ers/alice/code/a.png')],
  ['email', cut('联系 alice@|example.com')],
  ['github-token', cut('token: gh|p_') + 'a1'.repeat(18)],
  ['github-token', cut('github|_pat_') + 'A1_'.repeat(10)],
  ['npm-token', cut('//registry.npmjs.org/:_authToken=np|m_') + 'Ab1'.repeat(12)],
  ['sk-key', cut('ANTHROPIC_API_KEY=s|k-ant-') + 'x'.repeat(40)],
  ['sk-key', cut('key = "s|k-') + 'Z9'.repeat(16) + '"'],
  ['slack-token', cut('xo|xb-') + '1234567890-abcdef'],
  ['aws-key', cut('aws_access_key_id = AK|IA') + 'ABCDEFGHIJ234567'],
  ['private-key', cut('-----BEG|IN RSA PRIVATE KEY-----')],
  ['private-key', cut('-----BEG|IN OPENSSH PRIVATE KEY-----')],
  ['bearer', cut('Authorization: Bea|rer ') + 'eyJ'.repeat(10)],
  ['coda-token', cut('CODA_TO|KEN=') + 'f00ba4'.repeat(3)],
  ['coda-token', cut('"CODA_TO|KEN": "') + 'f00ba4'.repeat(3) + '"'],
];

test('检查：每条规则对构造的输入都报出来，带文件和行号；正常的写法不报', () => {
  const lines = ['第一行没有问题', ...BAD.map(([, text]) => text)];
  const problems = check([file('docs/a.md', lines)], []);
  assert.deepEqual(found(problems), BAD.map(([rule], index) => `docs/a.md:${index + 2}:${rule}`));
  for (const problem of problems) assert.equal(problem.reason, RULES.find((rule) => rule.id === problem.rule).reason);

  const fine = [
    'react@18.3.1、@coda-console/coda-artifacts、`@media (min-width: 1px)`',
    'mask-' + 'x'.repeat(30), // sk- 前面接着字母，不是密钥
    'CODA_TOKEN=$CODA_TOKEN、CODA_TOKEN=<令牌>、"CODA_TOKEN": ""',
    'Bearer <token>',
    'xAKIA' + 'ABCDEFGHIJ234567', // base64 串的中间
    '调研的结论写在这里（research 不带斜杠）',
    '/home/me/a.png、/tmp/x',
  ];
  assert.deepEqual(check([file('docs/b.md', fine)], []), []);
  assert.deepEqual(check([{ path: 'a.woff2', content: Buffer.from([0, ...Buffer.from(cut('/Us|ers/alice'))]) }], []), [], '含 NUL 的当二进制，不查');
});

test('白名单只放过列明的文件和规则：同一个文件里别的规则照样报，别的文件里同一条规则照样报', () => {
  const allowed = [{ file: 'licenses/x.txt', rule: 'email', reason: '许可原文' }];
  const email = cut('Copyright (c) Alice <alice@|example.com>');
  const problems = check([
    file('licenses/x.txt', [email, cut('/Us|ers/alice/x')]),
    file('licenses/y.txt', [email]),
  ], allowed);
  assert.deepEqual(found(problems), ['licenses/x.txt:2:local-path', 'licenses/y.txt:1:email']);

  // 脚本里写死的白名单：每条都是一个确切的文件和一条已有的规则，带理由。
  const ids = new Set(RULES.map((rule) => rule.id));
  for (const one of ALLOWED) {
    assert.ok(ids.has(one.rule), `${one.file}：没有规则 ${one.rule}`);
    assert.ok(one.reason, `${one.file}：没写理由`);
    assert.doesNotMatch(one.file, /[*?]|\/$/, `${one.file}：要写确切的文件`);
  }
  // 编辑器许可原文里放过邮箱，不放过本机路径和令牌。
  const vite = check([file('plugin/view/editor/licenses/vite.txt', [email, cut('/Us|ers/alice/x'), cut('gh|p_') + 'a1'.repeat(18)])]);
  assert.deepEqual(found(vite), ['plugin/view/editor/licenses/vite.txt:2:local-path', 'plugin/view/editor/licenses/vite.txt:3:github-token']);
});

const SCRIPT = fileURLToPath(new URL('../scripts/export-public.mjs', import.meta.url));

/** 临时 git 仓库：files 是 { 路径: 内容 }，提交一次。 */
async function repoWith(t, files) {
  const repo = await mkdtemp(join(tmpdir(), 'export-public-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), content);
  }
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=test', '-c', `user.email=${cut('test@|example.com')}`, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init');
  return { repo, git };
}

/** 目录里的全部文件：{ 相对路径: { content, mode } }。 */
async function tree(dir, prefix = '') {
  const out = {};
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const path = join(prefix, entry.name);
    if (entry.isDirectory()) Object.assign(out, await tree(dir, path));
    else out[path] = { content: await readFile(join(dir, path)), mode: (await stat(join(dir, path))).mode & 0o777 };
  }
  return out;
}

test('在临时 git 仓库里导出：去掉排除的目录，只取提交里的内容，两次导出逐字节相同，输出目录不空就拒绝', async (t) => {
  const { repo } = await repoWith(t, {
    'README.md': '# 公开\n',
    'docs/a.md': '设计\n',
    'bin/run.sh': '#!/bin/sh\n',
    [`${EXCLUDED[0]}notes.md`]: cut('/Us|ers/alice/x\n'),
    [`${EXCLUDED[0]}platform/b.md`]: 'b\n',
    [`${EXCLUDED[1]}mac.json`]: '{}\n',
  });
  await chmod(join(repo, 'bin/run.sh'), 0o755);
  execFileSync('git', ['-C', repo, 'update-index', '--chmod=+x', 'bin/run.sh']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=test', '-c', `user.email=${cut('test@|example.com')}`, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'x']);
  // 工作区里没提交的改动和新文件不进导出。
  await writeFile(join(repo, 'README.md'), cut('# 改了 /Us|ers/alice\n'));
  await writeFile(join(repo, 'untracked.md'), 'x\n');

  const work = await mkdtemp(join(tmpdir(), 'export-public-out-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const first = await exportTree({ repo, out: join(work, 'one') });
  assert.deepEqual(first.files.map((one) => one.path), ['README.md', 'bin/run.sh', 'docs/a.md']);
  assert.deepEqual(first.problems, []);
  const one = await tree(join(work, 'one'));
  assert.deepEqual(Object.keys(one).sort(), ['README.md', 'bin/run.sh', 'docs/a.md']);
  assert.equal(one['README.md'].content.toString(), '# 公开\n');
  assert.equal(one['bin/run.sh'].mode, 0o755);
  assert.equal(one['docs/a.md'].mode, 0o644);

  await mkdir(join(work, 'two'));
  await exportTree({ repo, commit: first.sha, out: join(work, 'two') });
  assert.deepEqual(await tree(join(work, 'two')), one);

  await assert.rejects(exportTree({ repo, out: join(work, 'one') }), /已存在且不空/);
  assert.deepEqual(await tree(join(work, 'one')), one, '拒绝时不删、不改原有的文件');
});

test('命令：留下的文件里有问题时以非零退出码结束，按「文件:行号: 原因」列出全部', async (t) => {
  const { repo } = await repoWith(t, {
    'README.md': `# 公开\n见 [调研](${EXCLUDED[0]})\n`,
    'docs/a.md': cut('一\n读的是 /Us|ers/alice/code\n'),
    [`${EXCLUDED[1]}mac.json`]: '{}\n',
  });
  await mkdir(join(repo, 'scripts'));
  await copyFile(SCRIPT, join(repo, 'scripts/export-public.mjs'));
  execFileSync('git', ['-C', repo, 'add', '-A']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=test', '-c', `user.email=${cut('test@|example.com')}`, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'script']);

  const out = join(await mkdtemp(join(tmpdir(), 'export-public-out-')), 'out');
  t.after(() => rm(dirname(out), { recursive: true, force: true }));
  const run = spawnSync(process.execPath, [join(repo, 'scripts/export-public.mjs'), '--out', out], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /^README\.md:2: 指向不公开的目录/m);
  assert.match(run.stderr, /^docs\/a\.md:2: 本机路径（local-path）$/m);
  assert.match(run.stderr, /检查没过：2 处问题/);
  assert.deepEqual(Object.keys(await tree(out)).sort(), ['README.md', 'docs/a.md', 'scripts/export-public.mjs']);

  const usage = spawnSync(process.execPath, [join(repo, 'scripts/export-public.mjs')], { encoding: 'utf8' });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /用法/);
});
