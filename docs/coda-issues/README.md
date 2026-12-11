# 给 Coda 的 issue 草稿

Coda Artifacts 需要 Coda 平台补的能力。Coda 后端的仓库不公开，issue 提在公开的插件仓库 [coda-console/coda-plugins](https://github.com/coda-console/coda-plugins)。

## 草稿与状态

2026-12-12 按 Coda 后端 20261211010922（API Level 69）重新核对过。核对的细节，以及做 HTML 之前插件这边先做什么，见 [plan-html.md](../plan-html.md)。

| 编号 | 草稿 | 内容 | 状态 |
| --- | --- | --- | --- |
| 1 | [1-file-viewer-write-back.md](1-file-viewer-write-back.md) | 文件查看器可写回，或把会话和路径交给查看器 | **没提**，平台已部分满足。<br>已有：`contributes.fileViewers`（Level 23），查看器拿到文件的地址，插件模块能自己写回。<br>还缺两样：打开时不带会话；扩展名只认最后一段，`.board.json` 只能声明成 `json`，会接管所有 `.json` 的默认打开 |
| 2 | [2-isolated-content-frame.md](2-isolated-content-frame.md) | 插件视图里可嵌入的隔离内容框 | **已提** [#632](https://github.com/coda-console/coda-plugins/issues/632)。sandbox 子框能不能加载，真机试过后补在评论里 |
| 3 | [3-session-inbox.md](3-session-inbox.md) | 会话收件箱，含会话线程卡片 | **已提** [#634](https://github.com/coda-console/coda-plugins/issues/634)，收窄为「投递能唤醒会话、按 key 合并、送达前可撤回」。<br>平台已有的绕路：插件自带一个流程，用 `tell-session` 叫醒会话，待真机验证 |
| 4 | [4-local-web-preview-for-plugins.md](4-local-web-preview-for-plugins.md) | 应用内本机网页预览向插件开放，并支持一组来源 | 搁置，没有变化 |
| 5 | [5-plugin-size-limit.md](5-plugin-size-limit.md) | 插件体积上限：放宽视图静态资源，或提供资源包与设备缓存 | **已提** [#635](https://github.com/coda-console/coda-plugins/issues/635)；上限没变：整个包 10 MiB，单个文件 8 MiB |
| 6 | [6-plugin-view-workers-and-secure-context.md](6-plugin-view-workers-and-secure-context.md) | 插件视图：允许用自己的文件起 Worker，`coda-view:` 视为安全来源，提供可用的本地存储 | **已提** [#633](https://github.com/coda-console/coda-plugins/issues/633)，加上重新载入视图。<br>「存放图片等资源的地方」一条没提：平台已有 `coda-view://blob/`（单次 5 MiB），待真机验证 |
| 7 | [7-mac-stream-large-write-tail-held.md](7-mac-stream-large-write-tail-held.md) | Mac 上服务流式回答里一次大的写出，末尾要等下一次写出才交给页面 | **没提**：先在当前版本上重跑传输测试，还在再提 |

草稿文件保留写的时候的样子：其中的 API Level 67、客户端源码的行号是当时的依据。提出去的正文以 GitHub 上的 issue 为准。

## 优先级

2026-12-12 更新。

| 优先级 | 草稿 | 理由 |
| --- | --- | --- |
| 最高 | 3：会话投递 | 批注发过去，闲着的会话不处理，人还得去会话里再说一句话。白板的批注闭环卡在这里 |
| 最高 | 2：隔离内容框 | HTML 产物（原型图、网页应用）要在视图里跑不可信的页面；没有它，只能做不跑脚本的静态预览 |
| 其次 | 6：Worker、安全上下文、存储、重新载入 | 已有绕过办法；缺安全上下文的库用不了；不能整页重新载入，「换一个白板」只能跳回入口地址 |
| 其次 | 1：文件查看器 | 入口现在靠侧栏视图。`fileViewers` 支持多段后缀、带上会话之后，回复里的文件链接就能直接打开白板 |
| 其次 | 7：Mac 流式 | 已有对策，实时的大改动最多晚一个心跳；先复测 |
| 再次 | 5：体积上限 | 一种编辑器放得下；加第二、第三种编辑器时会卡住 |
| 搁置 | 4：本机网页预览 | 暂时用不上 |

会话列表不需要新的 issue：外壳的「发给」用 `coda/thread@1` 的权限组 `read` 列出本机会话（`coda.list`），再逐个查 `workspace` 比较目录（[module-api.md](../module-api.md) 第 9 节）。
