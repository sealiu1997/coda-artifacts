# 插件视图：允许用插件自己的文件起 Worker，把 `coda-view:` 视为安全来源，提供可用的本地存储

来自 [Coda Artifacts](https://github.com/coda-console/coda-plugin-artifacts)。这个插件在会话旁的视图里跑一个完整的网页白板编辑器，之后还要加分层图片编辑器。

## 场景

插件要在视图里跑现成的网页编辑器。这类编辑器：

- 把耗时的活放进 Worker：白板编辑器现在有一个（手绘风格的上色）；计划中的分层图片编辑器要在 Worker 里做分层 PSD 和 PNG 的编解码（见下面「新增的场景」）；
- 用 `crypto`、剪贴板这些标准接口；
- 把偏好、草稿存在本地存储里；
- 出了异常时，能整页重新载入，回到干净的初始状态。正常换文件会在页面内完成，不靠它。

用户在 Mac 和 iPhone 上都会打开它。

## 现状

依据：2026-12-10 在 Mac 和 iPhone（iOS 18.7）上用插件的诊断实测，2026-12-12 对照 Coda 后端 20261211010922（API Level 69）确认没有变化。

插件视图是 `sandbox="allow-scripts"` 的框，来源不透明（`self.origin` 为 `null`），文件地址是 `coda-view://view/…`。实测：

- **不能用插件自己的文件起 Worker。**
  - `new Worker('coda-view://view/…/worker.js')` 构造照常返回，随后报 `error` 事件，没有错误信息。
  - 只有 blob 地址的 Worker 能起，而 CSP 里写的是 `worker-src coda-view: blob:`。
- **不是安全上下文。** `isSecureContext` 为 false，没有 `crypto.randomUUID`、`crypto.subtle`、`navigator.clipboard`、`navigator.locks`。两台设备一样。
- **本地存储一读就抛错。** `localStorage`、`sessionStorage` 抛 `SecurityError`，`indexedDB.open` 也抛。
- **不能整页重新载入。** `location.reload()` 被挡下，页面没有任何反应；桥上也没有重新载入的方法。

## 我们现在的绕过办法

- **Worker**：启动时把每个 Worker 脚本取来，做成 blob 地址，改用经典 Worker 起。
  - 前提是每个 Worker 都是不依赖别的文件的单文件脚本。
  - 启动时要多取一份脚本：现在只剩一个 Worker 脚本，574,041 字节；iPhone 上经中转。
- **存储**：编辑器加载前，把 `localStorage`、`sessionStorage` 换成内存实现，关掉视图就没了。
- **安全上下文**：垫不了。复制文字改走 `execCommand('copy')`；复制图片、用 `crypto.subtle` 的库，都用不了。
- **重新载入**：用 `location.replace(入口地址)` 跳回入口，被挡时请用户关掉视图再打开。

## 新增的场景：分层图片编辑

计划中的分层图片编辑器要打开分层 PSD，改图层后写回。解析 PSD、合成图层、编码 PNG 都很耗时，要放进 Worker。

- 现在只能先 `fetch` 脚本，再转成 `blob:` 地址起 Worker，并且 Worker 脚本要是不依赖别的文件的单文件脚本。
- 推断（没有实测）：脚本内容在页面里一份、Worker 里一份，iPhone 上要占两份内存。

## 希望的能力

以下任选或组合，按这个顺序：

1. **允许 `coda-view:` 的 Worker**：视图用自己插件目录里的文件起 Worker（经典和模块都要），和 CSP 里已经声明的 `worker-src coda-view:` 一致；模块 Worker 里按相对地址 `import` 同一插件的文件也能用。
2. **把 `coda-view:` 视为安全来源**：让 `isSecureContext` 为 true，`crypto.subtle`、`crypto.randomUUID` 可用。剪贴板可以仍由 Coda 按权限把关。
3. **可用的本地存储**：至少不要一读就抛错，只活在这次打开里也行；最好按插件持久化，并说明什么时候清理。
4. **重新载入视图**（优先级最低，只在异常恢复时需要）：例如桥上提供 `window.coda.reload()`，效果等同关掉再打开这个视图，但不收起侧栏、不离开页面。

## 为什么是通用能力

Worker、`crypto`、本地存储、整页重新载入，都是网页应用的基本设施，不是某种文件格式的需求。凡是把现成的网页编辑器、图表库、带 wasm 或编解码库的计算引擎放进插件视图的插件，都会碰到。

## 验收

1. 视图里 `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` 能起来，Mac 和 iPhone 都要。
2. 视图里 `isSecureContext` 为 true，`crypto.subtle.digest('SHA-256', …)` 和 `crypto.randomUUID()` 可用。
3. 视图里读写 `localStorage` 不抛错。
4. 调用重新载入后，视图回到入口，桥照常可用。

修订记录：2026-12-12，场景改成按现在的计划写（白板编辑器现只剩一个 Worker，补上分层图片编辑的 PSD、PNG 编解码）；Worker 的重传量改成现在的 574,041 字节；希望的能力里去掉 WebGPU，并把重新载入降到最后；删去首句里对借用编辑器来源的说明。

---

## 存档：2026-12-11 的剪贴板和粘贴图片补充

线上正文（#633）没有这一部分，原文留在这里。本仓库 [architecture.md](../architecture.md) 里的链接指向这里。

依据：测试台（无头 Chrome，`--webkit-limits` 复刻非安全上下文）和代码核查。**真机（Mac、iPhone 的 WKWebView）上的复制、粘贴都还没测**，下面标明哪些是推断。

- **复制**：视图里没有 `navigator.clipboard`。我们已在编辑器里加了退路：没有剪贴板接口时经 `document.execCommand('copy')` 写文字（`vendor/open-artifacts/CHANGES.md`）。白板的复制、剪切原本就走浏览器的 copy 事件，不受影响。测试台 `--webkit-limits` 下「Copy link to item」和 ⌘C 都写进了剪贴板。复制图片（导出 PNG 到剪贴板）仍做不到：`execCommand` 只能写文字格式。
- **从「预览」或浏览器复制的图片**：剪贴板里有图片数据。WebKit 一般在 paste 事件的 `clipboardData.files` 里给出图片文件，编辑器按文件插入（推断，真机未测）。测试台用合成的粘贴事件验证了编辑器这一侧能插入。
- **在 Finder 里复制图片**：剪贴板里只有文件的路径，编辑器原来把路径当文字贴进来。现在编辑器认出「图片文件的路径」后，经插件模块按路径读文件再插入（`plugin/lib/paste.mjs`）。
  - 只认会话工作目录之内的文件（解开链接后），上限 20 MB。
  - 工作目录之外的图片读不了，照旧贴成文字并提示原因。
  - 如果真机上 paste 事件同时给了文件，以文件为准。
- **贴进来的图片会被压到多大**（OA 的规则，没有上传能力时图片内联进白板）：
  - 规则：内联图片不超过 70 KB。先按长边 1280 像素编码，超了就每次缩到 0.7 倍，直到不超过 70 KB，最小到 64 像素。
  - 编码优先 WebP，编不出就用 JPEG（有透明的用 PNG）。WebKit 的 canvas 编不出 WebP（推断），所以真机上是 JPEG。
  - 测试台实测：一张 1200×713 的界面截图，Chrome 存成 WebP 1200×713、24 KB；模拟 WebKit（不给 WebP）存成 JPEG 1200×713、60 KB。
  - 照片、视网膜屏截图这类细节多的大图会缩得更厉害。例如 2400×1600 的杂色图，在 Chrome 里缩到 438×292。

希望平台补的（任选）：

- paste 事件里把 Finder 复制的文件作为 `File` 给视图（Safari 本身就这样）。有了它，不用再经模块按路径读，工作目录之外的图片也能贴。
- 把 `coda-view:` 视为安全来源（见上文），或由 Coda 按权限提供剪贴板读写。这样 `navigator.clipboard.read()`、`write()` 能用，可以复制图片、从菜单粘贴。
- 给插件视图一个存放图片等资源的地方（相当于 OA 的 assets 能力），让图片不必压到 70 KB 内联进白板。

在平台补上之前的替代做法：

- 工作目录之外的图片：先拷进会话工作目录，再从 Finder 复制它；或者在「预览」里打开图片，复制图片内容再粘贴。
- 想要清晰的大图：目前没有办法，内联上限 70 KB，要等上面第三条。
