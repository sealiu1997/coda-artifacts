# 0.1.2 状态目录样本

白板（`.board.json`）的插件状态目录，由 0.1.2 的插件代码真实跑出来，不是手写的。`test/state-sample.test.mjs` 把它复制到临时目录载入，
核对版本列表、每一版、两版比较、恢复、批注线程和投递记录，结果与生成时记下的 `expected.json` 整体一致。后面几块改版本、批注的内部实现时，拿它当回归基线。

- 生成时的提交：`88c12c55d371713757c191fd8be4256eb7d4ba01`（插件版本 0.1.2）；文件编号 `543de1cd525fc586b5c8dd90`；版本到 57，第 50 版有快照。
- 内容：`state/files/<编号>/`（meta.json、ops.jsonl、snapshots/、blobs/、comments.json、deliveries.jsonl）、`state/last/`（上次打开的记录）、
  `workspace/board.board.json`（生成结束时的白板文件，必须和写回标记对得上）。
- `manifest.json`：每个文件的 sha256，测试先核对，防止被手改。`expected.json`：生成时记下的预期。
- 位置字段：文件编号由「检出目录 + 路径」算出，meta.json 里有检出目录。样本里 meta.json 和 last/*.json 的 `checkout` 是占位 `<WORKSPACE>`，
  测试载入时只改三处：目录名和 meta.json 的 `id`（换成临时工作目录算出的编号）、meta.json 和 last/*.json 的 `checkout`（换成临时工作目录）。别的文件（ops.jsonl、快照、blob、批注、投递记录）一个字节不改。
- 重新生成：只有有意换基线时才做。`git worktree add <目录> 88c12c55d371713757c191fd8be4256eb7d4ba01` 取出生成时的提交，再 `node test/support/make-state-sample.mjs --plugin <目录>/plugin`；
  脚本只接受 0.1.2 的插件：不加 `--plugin`（用现在的 `plugin/`）在版本不是 0.1.2 时报错退出，plugin/ 有未提交的改动时也拒绝运行。重新生成后文件编号、时间、批注编号都会变，整个目录一起提交。
