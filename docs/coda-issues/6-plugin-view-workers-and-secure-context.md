# 插件视图：允许用插件自己的文件起 Worker，把 `coda-view:` 视为安全来源，提供可用的本地存储

## 场景

插件要在视图里跑一个完整的网页编辑器，例如白板、文档、表格编辑器。这类编辑器把耗时的活放进 Worker（绘制风格、导出 PDF、GIF、视频压缩），用 `crypto` 等标准接口，把偏好和草稿存在 `localStorage` 里。用户在 Mac 和 iPhone 上都会打开它。

## 现状

依据：2026-12-10 在真实的 Mac 和 iPhone（iOS 18.7）客户端上，用插件的平台诊断实测，10:3x 一次、11:35 一次（Worker 改用 blob 地址之后，加了逐项的安全上下文检查）。Mac 客户端的视图是 WKWebView（`AppleWebKit/605.1.15`），iPhone 经中转连到 Mac 上的插件。整理见 `docs/spike/platform-findings.md` 的「真机结果」。

插件视图是 `sandbox="allow-scripts"` 的 iframe，来源不透明（`self.origin` 为 `null`），文件地址是 `coda-view://view/...`。实测：

- **不能用插件自己的文件起 Worker。**
  - `new Worker('coda-view://view/.../worker.js')` 构造照常返回，随后报 `error` 事件，没有错误信息（诊断测的是模块 Worker）。
  - 只有 blob 地址的 Worker 能起。CSP 的 `worker-src coda-view: blob:` 写明允许 `coda-view:`，实际不行。
- **不是安全上下文。** `isSecureContext` 为 false，没有 `crypto.randomUUID`、`crypto.subtle`、`navigator.clipboard`、`navigator.locks`（11:35 实测，两台一样）。
  - `VideoEncoder` 两台都有，和「按规范只在安全上下文里有」推的不同；`VideoFrame`、`AudioEncoder` 没查。
  - WebGPU（`navigator.gpu`）按规范也只在安全上下文里有，诊断没查过。
- **本地存储被禁。** `localStorage`、`sessionStorage` 一读就抛 `SecurityError: The operation is insecure.`；`indexedDB.open` 抛 `SecurityError: IDBFactory.open() called in an invalid security context`。

## 对插件的影响

以借用的 Open Artifacts 白板编辑器为例：

- **Worker**：编辑器的 Worker 起不来。白板能画出来，但手绘、水彩风格用不了，而且没有任何可见的报错。（用下面的绕过办法后，11:35 复测两台都起来了。当时有 4 个 Worker：手绘风格、导出 PDF/ZIP、GIF、视频压缩；后三项随整板导出、视频压缩从编辑器里裁掉，现在只剩手绘风格一个。）
- **存储**：编辑器入口在 `try` 之外读 `localStorage`，不垫就直接白屏。
- **安全上下文**：
  - 复制链接失败（`navigator.clipboard` 没有）；
  - 用 `crypto.randomUUID`、`crypto.subtle` 的第三方库在这里会出错。这个编辑器恰好没用到，换一个编辑器就不一定了；
  - 要 WebGPU 的库（渲染、本地推理）多半用不了，没实测。

## 我们的绕过办法

都在插件自己的宿主代码里，见 `docs/spike/platform-findings.md` 第 3 节：

- **Worker**：构建时列出所有 Worker 脚本。视图启动、编辑器加载前，先 `fetch` 取到这些脚本的内容，各做一个 blob 地址，再把 `window.Worker` 换成包装，改用 blob 地址的经典 Worker 起。
  - 前提是每个 Worker 都是不依赖其他文件的单文件经典脚本，按相对地址取文件的 Worker 这样起不来。
  - 启动时要多取约 1.5 MB，iPhone 上每次打开都要经中转重传。
- **存储**：在编辑器加载前用 `Object.defineProperty` 把 `localStorage`、`sessionStorage` 换成内存实现。关掉视图就没了，要留的另经模块存。
- **安全上下文**：`crypto.getRandomValues` 在非安全上下文里也有，编辑器生成 id 用的是它。缺的那几项垫不了，相应功能只能不提供。

## 希望的能力

以下可任选或组合：

- **允许 `coda-view:` 的 Worker。** 视图用自己插件目录里的文件起 Worker（经典和模块都要），与 CSP 已声明的 `worker-src coda-view:` 一致。模块 Worker 里按相对地址 `import` 同一插件的文件也能用。
- **把 `coda-view:` 视为安全来源。** 例如 WKWebView 里把这个 scheme 登记为安全的，让 `isSecureContext` 为 true，`crypto.subtle`、`crypto.randomUUID`、`navigator.clipboard`、WebGPU 可用。剪贴板可以仍由 Coda 按权限把关。
- **给插件视图一个稳定的来源。** 例如每个插件一个固定的来源，而不是不透明来源。这样 Worker、存储的同源检查都有了依据，插件之间仍然隔离。
- **可用的本地存储。** 至少不要一读就抛错，可以是只活在这次打开里的存储。最好按插件持久化，并说明清理时机。

## 不做会怎样

每个在视图里跑网页应用的插件都要自己写一套 Worker 改写和存储垫片。写不对的话，像这次一样白板照常显示，背后的功能却悄悄失效。依赖安全上下文的库和功能（加密摘要、剪贴板、WebGPU）无法使用。

## 为什么是通用能力

Worker、`crypto`、本地存储都是网页应用的基本设施，不是某种文件格式的需求。凡是把现成网页编辑器、图表库、带 wasm 的计算引擎放进插件视图的插件都会碰到。

## 验收

1. 视图里 `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` 能起来；Worker 里按相对地址 `import` 同一插件的文件也能用。Mac 和 iPhone 都要。
2. 视图里 `isSecureContext` 为 true，`crypto.subtle.digest('SHA-256', …)` 和 `crypto.randomUUID()` 可用。
3. 视图里读写 `localStorage` 不抛错。
4. 去掉 Coda Artifacts 的 Worker 包装和存储垫片后，平台诊断各项仍然通过。

## 补充（2026-12-11）：剪贴板和粘贴图片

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

## 补充（2026-12-11）：重新载入视图

依据：读 Coda 客户端源码（`daada136`），见 `docs/spike/platform-findings.md` 第 3.7 节。**真机上还没试过下面的绕过办法。**

- **现状**：插件框架只放行导航类型为 `.other`、地址正好是入口地址的导航（`PluginView.swift` 的导航规则）。`location.reload()` 是 `.reload`，被取消，页面没有任何反应。桥上也没有重新载入的方法。
- **影响**：页面装上的东西拆不干净时（如 OA 编辑器的模块状态），想回到干净的初始状态只能整页重新载入。白板的「换一个白板」「重新打开」都需要它。2026-12-11 真机验收时「换一个白板」点了没反应，就是这个原因。
- **我们的绕过办法**：页面启动时记下入口地址，用 `location.replace(入口地址)` 跳回去（导航类型是 `.other`，按规则应当放行）。约 2 秒后页面还在，就请用户关掉视图再打开，有 `window.coda.close()` 时给按钮。
- **希望的能力**：桥上提供重新载入视图的方法，例如 `window.coda.reload()`：重新读取入口、注入桥，等同关掉再打开这个视图，但不收起侧栏、不离开页面。或者在导航规则里放行指向入口地址的 `.reload`。
