# 视图沙箱实测记录

本块要回答一个问题：OA 的白板编辑器能不能原样跑在 Coda 插件视图的沙箱里。

答案是能。2026-12-10 在真实的 Mac 和 iPhone（iOS 18.7）上各跑了一次诊断，见下面「真机结果」。要做的事都在我们自己的宿主代码里，没有改 OA：

- 在编辑器加载前装好 `window.openartifacts`；
- 给 `localStorage`、`sessionStorage` 垫上内存实现；
- 编辑器的 Worker 先取到脚本内容，改用 blob 地址起（第 3.2 节）。

插件视图不是安全上下文，缺的接口只影响几项非核心功能，见第 3.5 节。真机诊断步骤见 [device-check.md](device-check.md)。Worker 改用 blob 地址之后在两台真机上又跑了一次，编辑器的 Worker 起来了，见下面「11:35 复测」。

## 真机结果（2026-12-10）

2026-12-10 用插件的平台诊断（见 [device-check.md](device-check.md)）在两台真机上各跑了两次，下面的结论都出自插件模块写出的诊断结果：

- Mac：Coda 的 Mac 客户端，视图是 WKWebView，`AppleWebKit/605.1.15`，10:32 一次；
- iPhone：Coda 的 iPhone 客户端，iOS 18.7，经中转连到 Mac 上的插件，10:33 一次；
- 11:35 复测：同样的两台设备，Mac 11:35:09、iPhone 11:35:40（时间均为 UTC）。

10:3x 的两份是用当时的插件跑的，Worker 的处理还是旧垫片（第 3.2 节写了为什么它在真机上没起作用）。下表是这两份的结果；11:35 的两份见表后的「11:35 复测」。

| 检查 | Mac | iPhone | 说明 |
| --- | --- | --- | --- |
| 编辑器启动 | ✓ | ✓ | 要了 user、db、comments、assets、agent、room、downloads、history（2026-12-12 起不再要 room、downloads） |
| 未捕获的错误 | ✓ | ✓ | 没有。Worker 起不来只在 Worker 对象上报 `error` 事件，不算未捕获的错误，所以这一项看不出 Worker 的问题 |
| 白板渲染 | ✓ 437 毫秒 | ✓ 465 毫秒 | 示例 12/12 个元素画出来了 |
| db 变更订阅（隔离数据） | ✓ | ✓ | |
| ES 模块动态加载 | ✓ | ✓ | 插件文件和 blob 地址都可以 |
| 插件文件地址的模块 Worker | ✗ | ✗ | 构造不抛错，随后报 `error` 事件，没有错误信息 |
| blob 地址的经典 Worker | ✓ | ✓ | |
| blob 地址的模块 Worker | ✓ | ✓ | 与 Chrome 不同（Chrome 里起不来） |
| 经旧垫片的模块 Worker | ✗ | ✗ | 旧垫片按「构造会不会同步抛错」判断要不要改写，WebKit 不抛，于是只记录、不改写，等于没垫 |
| 编辑器的 `whiteboard-looks` | ✗ | ✗ | 照插件文件地址起，失败。白板照样画出来了，但依赖 Worker 的功能（手绘风格等）用不了 |
| WebAssembly | ✓ | ✓ | |
| WebGL | ✓ | ✓ | webgl2、webgl 都是 Apple GPU |
| localStorage、sessionStorage | ℹ | ℹ | 都抛 `SecurityError: The operation is insecure.`；`defineProperty` 换成内存实现成功，编辑器正常 |
| IndexedDB | ℹ | ℹ | `SecurityError: IDBFactory.open() called in an invalid security context`；编辑器不用 |
| 用我们装的运行时 | ✓ | ✓ | `window.openartifacts` 1.8.0；插件之外没有请求，没有 CSP 拦截 |
| connectShell 返回 null | ✓ | ✓ | 没向父窗口发 OA 外壳消息；注入脚本到第一次要能力 383 / 412 毫秒（只记录） |
| coda.serve 流式响应 | ✓ | ✓ | 逐条到达：相邻间隔中位 102 / 101 毫秒，首条在请求后 66 / 58 毫秒，首末相隔 915 / 916 毫秒。iPhone 经中转 |
| 安全上下文 | 否 | 否 | `isSecureContext` 为 false，`crypto.randomUUID`、`crypto.subtle` 都没有；`self.origin` 为 `null` |

「写出到收到」两台分别是约 570 和约 8400 毫秒，不算数：这一项用模块和视图两端的时钟相减。首条在请求后约 60 毫秒就到了，可见它不是延迟，而是两端时钟的差。iPhone 那条是两台机器的时钟不一致；Mac 上也有约 570 毫秒的固定差，原因没有查。判定只用视图一端的时钟，不受影响。

### 11:35 复测（Worker 改用 blob 地址之后）

这两份是 Worker 改用 blob 地址（第 3.2 节的新做法）之后跑的。和 10:3x 那两份比，不同的只有这几处，其余各项（编辑器启动、渲染、db 订阅、模块加载、WebAssembly、WebGL、存储、运行时、外壳、流式）结论一样：

| 检查 | 10:3x | 11:35 | 说明 |
| --- | --- | --- | --- |
| 编辑器的 Worker | ✗ / ✗ | ✓ / ✓ | Mac、iPhone 都是 `whiteboard-looks` 经 blob 起来、回了 2 条消息；编辑器的 4 个 Worker 脚本按编辑器的起法（blob 地址的经典 Worker）各起一次，都起来了 |
| 垫片（`meta.shims`） | Worker：只记录，不改写 | Worker：编辑器的 4 个改用 blob 地址 | 平台原本的三种起法照旧：插件文件地址的模块 Worker 出错，blob 地址的经典、模块 Worker 都可以 |
| 安全上下文与加密接口 | 没有这一项 | ℹ / ℹ（新加的检查） | 两台都是：`isSecureContext` false；有 `crypto.getRandomValues`；没有 `crypto.randomUUID`、`crypto.subtle`、`navigator.clipboard`、`navigator.locks`；**有 `VideoEncoder`**（和按规范推的不同，见第 3.5 节） |
| 白板渲染 | 437 / 465 毫秒 | 461 / 592 毫秒 | 都是 12/12 个元素 |
| 流式：相邻间隔中位、首条 | 102 / 101 毫秒，66 / 58 毫秒 | 102 / 103 毫秒，66 / 32 毫秒 | 仍是逐条实时到达 |
| 流式：「写出到收到」 | 约 570 / 8400 毫秒 | 891 / 8729 毫秒 | 仍是两端时钟的差，不算数（见上） |

结论和处理：

| 问题 | 处理 | 测试台怎么验 |
| --- | --- | --- |
| 插件文件地址起不来 Worker | 编辑器的 4 个 Worker 都是单文件经典脚本（2026-12-12 裁剪后只剩手绘风格一个，见第 7 节）。启动时按构建清单取到内容，改用 blob 地址的经典 Worker 起（第 3.2 节）。11:35 复测两台真机都通过 | `--webkit-limits` 复刻这条限制，编辑器的 Worker 起得来、`whiteboard-looks` 回了消息 |
| 网页存储抛错 | 内存实现，真机上已经有效（第 3.1 节） | 默认模式就是这样 |
| 不是安全上下文 | 编辑、批注的路径上没有用到缺的接口，不用垫。复制链接不可用（2026-12-11 起编辑器改走 `execCommand('copy')`，12-12 起先走桥的 `window.coda.copy`，见 `vendor/open-artifacts/CHANGES.md`）；`VideoEncoder` 真机上有，用到它的 MP4 导出、视频压缩已裁掉（第 3.5 节） | `--webkit-limits` 去掉 `randomUUID`、`subtle`，非安全上下文下做拖动、新建、改文字 |

测试台默认模式没测出 Worker 和安全上下文的问题：它的 `127.0.0.1` 算安全上下文，Chrome 的 Worker 规则也和 WebKit 不同。所以加了 `--webkit-limits` 模式（第 1 节）。

## 1. 怎么测的

- 测试台：`node scripts/harness.mjs`，可加 `--ios`、`--insecure`、`--webkit-limits`、`--keep`，说明见脚本开头的注释。
- `--webkit-limits` 复刻真机上有、Chrome 里没有的限制，在编辑器和宿主代码之前装上：
  - 非 blob 地址的 Worker 照常构造，随后报 `error` 事件，与真机一致（不同步抛错，否则测不出旧垫片那种按抛错判断的问题）；
  - 视图用 `--insecure` 的假域名加载，不是安全上下文，并确认没有 `crypto.randomUUID`、`crypto.subtle`；
  - 除了默认的检查，还用真实的鼠标、键盘事件做一遍基本编辑：拖动、点工具栏「Note」新建便签并写字、双击形状改文字，都要写进 db；
  - 编辑器的 Worker 要经 blob 起来，`whiteboard-looks` 要回过消息。
- 浏览器：本机 Chrome 158，无头模式，WebGL 走 SwiftShader。
- 复刻的视图宿主，照 Coda 客户端 `origin/main` 76b13ffb 的 `Sources/CodaCore/PluginViewDocument.swift`：
  - 外层宿主页里放一个 `<iframe sandbox="allow-scripts" allow="autoplay; fullscreen">`。实测 `self.origin` 为 `null`，即来源不透明。
  - 只在入口 HTML 的 `<head>` 最前注入 CSP（客户端 `policy` 的原文，`coda-view:` 换成测试台地址）和桥脚本。
  - 桥沿用客户端的消息形状：`{codaView:'call'|'reply'|'event'}`。
  - 所有文件响应都带 `Access-Control-Allow-Origin: *`，客户端也这么做。
- 模块侧：用 mock 的 `coda`（`views.register`、`serve`、`plugin.state`）加载 `main.mjs`，状态目录在 `.cache/harness/state/`。
- 检查项：
  - 视图里的检查是 `view/host/probes.mjs`，和设备上的诊断面板是同一份代码。测试台从外壳的「⋯」打开诊断面板，再从模块写进状态目录的 JSON 读出结果。
  - 只有测试台能做的检查另外加了这些：
    - 用真实鼠标拖动元素，看有没有写进 db；
    - 编辑器起的 `whiteboard-looks` 有没有经 blob 起来并回过消息；
    - `--webkit-limits` 下：限制是否生效、新建便签、改文字；
    - 宿主页有没有收到 OA 外壳协议的消息；
    - 服务端收到的全部请求；
    - CDP 收集的所有 target（含跨进程 iframe 和 Worker）的未捕获异常；
    - 截图。
- 测试台和真实客户端的差别：
  - 宿主页经 HTTP（`/bridge`、`/events`）找模块，所以它的 CSP 比客户端多一条 `connect-src`。
  - 页面里 `fetch('coda-view://service/…')` 由测试台的桥改写到本地 `/service/`。
  - 浏览器是 Chrome（Blink）而不是 WKWebView。
  - `127.0.0.1` 是安全上下文；`--insecure` 改用一个映射到回环的假域名，跑非安全上下文。

## 2. 各项结果

2026-12-10 改了 Worker 之后的结果，退出码都为 0：

- 默认、`--ios`：27 项通过、0 项不通过、0 项未验证、2 项记录（存储、截图）；
- `--webkit-limits`、`--webkit-limits --ios`：29 项通过、0 项不通过、0 项未验证、3 项记录（多了安全上下文）。多出的通过项是限制已生效、新建便签、改文字。

| 检查 | 结果 | 说明 |
| --- | --- | --- |
| 编辑器启动 | ✓ | 挂载到 `#root`，读了 db。要过的能力：user、db、comments、assets、agent、room、downloads、history（2026-12-12 起不再要 room、downloads） |
| 未捕获的错误 | ✓ | 页面里没有；CDP 在页面、iframe 和所有 Worker（编辑器的和诊断起的）上都没收到异常，`console.error` 为 0 条 |
| 白板渲染 | ✓ | 初始加载时记下：示例 12 个元素都在画面上（`[data-wb-id]` 的包围盒非空），约 110 毫秒；诊断面板只读这个记录，不按当前画面重数。截图见 `.cache/harness/board.png`，水彩小图由编辑器的 Worker 画出 |
| db 变更订阅（隔离数据） | ✓ | 在一份隔离的内存 db 上测：自己的写不回声，模拟 agent 的写推给了订阅者。不读也不写用户正在编辑的白板，所以「编辑器收到外部改动后重画」这一点诊断里不再测 |
| 交互（只在测试台） | ✓ | 用 CDP 的真实鼠标事件把 `e3` 拖动 80×40 像素，缩放 59% 下变成 (+134.9, +67.4) 个白板单位；编辑器调了 `db.write`，桩里的文档随之改变。说明外壳栏让出的高度没有让点击坐标偏移 |
| ES 模块动态加载 | ✓ | `import()` 插件里的文件和 blob 地址都可以 |
| 编辑器的 Worker | ✓ | 只有观察到示例白板的 `whiteboard-looks` 至少回过一次包、且编辑器起的清单里的 Worker 都回过包才通过：启动报错（`trace.workers` 里任何一个出错，不按清单过滤；包装在原生构造同步抛错时先记下再抛出；清单里的脚本按编辑器的起法起不来、`window.Worker` 没换）不通过；还没起 `whiteboard-looks` 是未验证（水彩图没进视口时编辑器不会起它）；起了等 10 秒仍没回包不通过。判定行写明是哪一种。这次编辑器起的 `whiteboard-looks` 经 blob 起来、回了包；4 个脚本都跑完了顶层代码。平台原本的三种起法只作记录。见第 3.2 节 |
| 编辑器 Worker 判定的六个反例（只在测试台） | ✓ | 用真实的 trace，只把编辑器起过的 Worker 换成反例的记录：没起 → 未验证；起了没回包、`whiteboard-looks` 没回包而别的 Worker 回了 → 不通过（起了没回包）；启动报错、清单外的 Worker 报错 → 不通过（启动报错）；构造函数同步抛错（经真正的包装起一个 `type` 不合法的 Worker）→ 包装抛给调用方并记下，判不通过 |
| 诊断面板的总结（只在测试台） | ✓ | 面板顶部只按各项结论写：有不通过、未验证就写出项数，都没有才写「全部可用」；这次的总结与各项一致，有未验证的反例不出现「全部可用」 |
| 编辑器起的 Worker 回过消息（只在测试台） | ✓ | `whiteboard-looks` 给示例的水彩图上色，回了 1–2 条消息 |
| 安全上下文与加密接口 | ✓ / ℹ | 默认模式是安全上下文（✓）；`--webkit-limits` 下 ℹ：没有 `randomUUID`、`subtle`、`navigator.clipboard`、`navigator.locks`、`VideoEncoder`，`getRandomValues` 有。见第 3.5 节 |
| WebKit 限制已生效、新建便签、改文字（只在 `--webkit-limits`） | ✓ | 新建的便签和改过的 `e4` 文字都写进了 db |
| WebAssembly | ✓ | `WebAssembly.instantiate` 编译并调用成功（CSP 有 `'unsafe-eval'`） |
| WebGL | ✓ | webgl2 和 webgl 都拿得到上下文（SwiftShader） |
| localStorage 与 IndexedDB | ℹ | 三者都抛 `SecurityError`；前两个已垫上内存实现，编辑器不用 IndexedDB。见第 3 节 |
| 用我们装的运行时 | ✓ | `window.openartifacts` 1.8.0 是我们的；插件文件和本插件服务之外没有请求，也没有 CSP 拦截 |
| connectShell 返回 null | ✓ | 分两部分记。推断：地址不带 `open_artifacts_shell`，照 OA 源码（`runtime/src/shell.ts` 的 `shellOrigin`）立即返回 null。观察：编辑器走到了第一次要能力（`holdShellCover` → `connectHost` 之后），且这期间没向父窗口发 OA 外壳协议的消息（视图把 `window.parent` 换成先记录再转发的包装来看）；没观察到就报「未验证」。从注入编辑器脚本到第一次要能力约 70–100 毫秒，这个数包含整个编辑器的加载，只记录、不判定。旁证：测试台宿主页也没收到任何 `openArtifacts` 消息 |
| coda.serve 流式响应 | ✓ | 模块每 100 毫秒写一条，共 10 条。判定看序号（0–9 完整有序）和每条的收到时间：相邻两条的间隔中位数不低于发送间隔的一半（50 毫秒），首末条相隔不低于发送跨度的七成（630 毫秒）。不看读取次数。实测间隔中位约 101 毫秒，首末条相隔约 909 毫秒。同机写出到收到 0–1 毫秒 |
| 流式判定能认出攒批：1+9 一次到（只在测试台） | ✓ | 反例服务先写 1 条，约 900 毫秒后一次写 9 条：相邻间隔 901,0,0,…，中位 0，判定为不通过。只看首末相隔是认不出它的（首末相隔约 900 毫秒） |
| 流式判定能认出攒批：后 9 条拆开但挤在一起（只在测试台） | ✓ | 反例服务先写 1 条，约 900 毫秒后 9 条每隔 2 毫秒写一条：视图分 10 次读出，相邻间隔 901,2,2,…，中位约 2 毫秒，判定为不通过。数读取次数是认不出它的 |
| 诊断面板与写入状态目录 | ✓ | 从「⋯」打开；模块写出 `diagnostics/mac-<时间>.json`，`--ios` 时文件名开头是 `iphone-`；面板底部显示保存的路径 |
| 不发 OA 外壳消息、服务端请求、CDP 异常 | ✓ | 服务端只收到 `view/`、`fixtures/` 下的文件和 `/service/stream/` |

编辑器实际调用的方法：

- `user.me`
- `db.listing`、`db.get`、`db.onChange`
- `room.self`、`room.presence`、`room.peers`、`room.onPeers`、`room.onMessage`
- `agent.status`、`agent.onStatus`
- `comments.list`、`comments.onChange`
- `history.list`、`history.onChange`
- 拖动时还有 `db.write`、`room.emit`（光标广播）

2026-12-12 起多人协作的界面裁掉，编辑器不再要 `room`，宿主也不再给；上面的 `room.*` 调用不再有。

`downloads.browser` 被读过但桩里没有。它是可选项，没有就当作不在浏览器里保存。2026-12-12 起整板导出裁掉，编辑器不再要 `downloads`，宿主也不再给。启动时没有要 `artifact` 能力，桩里仍按任务要求实现了它。

没有被调用过、所以没有验证的桩方法：comments 的增改删、assets、artifact、downloads、history 的读取与恢复、agent 的 send。这些要等批注、版本等块接上时按编辑器的实际调用核对。

## 3. 遇到的问题和绕过办法

### 3.1 localStorage、sessionStorage 抛错，编辑器起不来

- **现象**：在没有 `allow-same-origin` 的沙箱里，读 `window.localStorage` 就抛 `SecurityError: … The document is sandboxed and lacks the 'allow-same-origin' flag`。
- **影响**：
  - OA 编辑器入口 `main.tsx` 顶层调用 `dropLegacyKeys()`（`whiteboard-editor/src/services/storage-scope.ts`）。它在 `try` 之外的数组字面量里取 `globalThis.localStorage`，主包求值时就中断，页面空白。
  - 改坏验证：去掉垫片再跑测试台，编辑器启动、白板渲染、运行时等项不通过，CDP 收到同一个 `SecurityError`（出自 `index-B7bzyCXe.js`），退出码为 1。
- **绕过**：
  - 编辑器加载前，若原生的会抛错，就用 `Object.defineProperty(window, 'localStorage', …)` 换成内存实现（含 `length`、`key()`），见 `view/host/shims.mjs`。
  - Coda 视图本来就不保存站点数据，内存实现不比原来少什么。编辑器存在这里的相机位置、偏好等，关掉视图就没了。要留的以后经模块存。
- **真机结果**：Mac 和 iPhone 上同样抛错（`SecurityError: The operation is insecure.`），`defineProperty` 换得上，编辑器正常启动。

### 3.2 Worker 用插件文件的地址起不来

- **现象**：
  - 真机（Mac、iPhone 的 WKWebView）：`new Worker('<插件文件地址>', { type: 'module' })` 构造照常返回，随后报 `error` 事件，没有错误信息。blob 地址的经典 Worker 和模块 Worker 都能起。
  - Chrome（测试台）：插件文件地址同步抛 `SecurityError: … cannot be accessed from origin 'null'`；blob 地址的经典 Worker 能起，模块 Worker 起不来。
  - 两边都能用的只有 blob 地址的经典 Worker。
- **OA 源码里的 Worker**，都写成 `new Worker(new URL('x.ts', import.meta.url), { type: 'module', name })`：

  | 名字 | 源码 | 用途 | 构建产物 |
  | --- | --- | --- | --- |
  | `whiteboard-looks` | `whiteboard-editor/src/services/drawing-looks.ts` | 手绘、水彩等风格 | `drawing-look-worker-*.js`，wasm（wb-geom）内联 |
  | `open-artifacts-export` | `wasm-export/src/index.ts` | 导出 PDF、ZIP | `worker-DLbl9tfW.js`，wasm 内联 |
  | `open-artifacts-gif` | `wasm-motion/src/gif-session.ts` | GIF | `worker-CJVux1rf.js`，wasm 内联 |
  | `video-shrink` | `editor-kit/src/video-shrink/queue.ts` | 插入视频时压缩 | `worker-BZ4ETy40.js`，它自己再起的子 Worker 本来就用 blob 地址 |
  | `open-artifacts-video` | `motion-export/src/clip/in-worker.ts` | 动画导出视频 | 白板编辑器的产物里没有 |

  Vite 把 Worker 打成 IIFE（默认格式）：不依赖其他文件，没有 `import`、`import.meta`，wasm 以 base64 内联、经 `initSync` 加载，也不按相对地址取文件。所以脚本内容放进 blob 照样能跑。
- **旧做法为什么在真机上不起作用**：旧垫片先用插件文件地址试起一个 Worker，构造不抛错就认为「可以直接起」、只记录不改写。WebKit 构造不抛错，失败在后面的 `error` 事件里，于是垫片没有改写，编辑器的 Worker 全部失败。旧垫片的另一半（经典 blob Worker 里 `import()` 插件文件地址）在真机上从来没跑到，也没有验证过。已删掉。
- **现在的做法**（只有这一套）：
  - `scripts/build-editor.mjs` 构建后扫产物里的 `new Worker(new URL(...))`，把 Worker 脚本列进 `plugin/view/editor/workers.json`，并核对每个都是单文件经典脚本，不是就构建失败。
  - `view/host/shims.mjs` 的 `installWorkers` 在编辑器加载前取到这些脚本，各做一个 blob 地址，再把 `window.Worker` 换成包装：清单里的地址改用 blob 地址的经典 Worker 起（去掉 `type: 'module'`，保留 `name`）；清单外的照原样交给平台。Worker 构造是同步的，所以必须在编辑器加载前取好，约 1.5 MB，与读示例并行。
  - 每个 Worker 记在 `trace.workers`：起法、收到几条消息、出错信息。
- **已验证**（测试台，默认和 `--webkit-limits`）：4 个脚本都能经 blob 起来并跑完顶层代码；`whiteboard-looks` 由编辑器起来并回了消息，示例的水彩图画出来了；拖动、新建、改文字正常。
- **改坏验证**：在 `--webkit-limits` 下让包装不生效（不替换 `window.Worker`），测试台的「编辑器起的 Worker 回过消息」不通过，退出码为 1。旧代码在这个模式下也不通过，失败的样子与真机相同（`whiteboard-looks` 经 direct 起、出错）。
- **未验证**：导出、GIF、视频压缩三个 Worker 只验证了能起来，没有触发这三个功能；真机上的新做法要等下一次真机诊断。（2026-12-12 起这三个 Worker 随整板导出、视频压缩裁掉了，见第 7 节。）

### 3.3 IndexedDB 不可用

`indexedDB.open` 抛 `SecurityError`。编辑器产物里没有用到 IndexedDB，不垫。

### 3.4 编辑器入口不用改

- `view/index.html` 是我们的入口。Coda 只给入口注入 CSP 和桥。
- `view/host/boot.mjs` 在运行时读 `editor/index.html`，按其中的 `<script type="module">` 和样式表加载，保留 `crossorigin`。产物里的相对路径（`import.meta.url`、CSS 里的字体）都相对它自己的位置，原样可用。
- 所以不需要调整产物的脚本。本块用的是 npm 包里现成的产物；之后换成了 `scripts/build-editor.mjs` 从 `vendor/open-artifacts/` 源码构建的产物（与 npm 产物逐字节一致），入口没有改。插件文件现在在 `plugin/` 下。
- 前提：插件文件的响应带 `Access-Control-Allow-Origin: *`（据源码，客户端对 `coda-view:` 的响应都加了），不透明来源下才能加载 `crossorigin` 的模块脚本和字体。

### 3.5 不是安全上下文

- **现象**：真机上 `isSecureContext` 为 false，`crypto.randomUUID`、`crypto.subtle` 都没有（`coda-view:` 不算安全来源）。11:35 复测逐项列出：两台都没有 `navigator.clipboard`、`navigator.locks`，有 `crypto.getRandomValues`；`VideoEncoder` 两台都**有**，和「按规范只在安全上下文里有」推的不同。诊断只查了 `VideoEncoder` 在不在，`VideoFrame`、`AudioEncoder` 没查，MP4 导出、插入视频时压缩也没在真机上试过。
- **查了哪些地方**：OA 源码（`vendor/open-artifacts/packages/`）和构建产物（含打进来的 npm 依赖，以产物为准）。

  | 接口 | 在哪里用 | 影响 | 处理 |
  | --- | --- | --- | --- |
  | `crypto.getRandomValues` | 新元素、评论、请求的 id | 非安全上下文也有 | 不用垫 |
  | `crypto.randomUUID` | 源码和产物里都没有 | 无 | 不垫 |
  | `crypto.subtle` | 产物里只在视频压缩 Worker（mediabunny）解密 CENC 加密的 MP4 时用 AES-CTR（2026-12-12 起视频压缩裁掉，产物里不再用到）。源码里 `protocol/src/mcp-events.ts` 的 HMAC 是服务端的，不在编辑器产物里；`live-store/src/doc-hash.ts` 的 SHA-256 本来就是纯 JS | 插入加密的 MP4 时压缩失败 | 不是算摘要，不垫，记在这里 |
  | `navigator.clipboard` | `link-card.ts` 的复制链接（`writeClipboardText`） | 复制链接失败：没有它时抛 `TypeError`，不是 `NotAllowedError`，所以也不会改走外壳写剪贴板（何况 `connectShell` 为 null）。画布上的 ⌘C、⌘X、⌘V 走 `copy`、`cut`、`paste` 事件，不用它 | 不垫。要做，得由插件经桥请 Coda 写剪贴板（2026-12-11 起 `writeClipboardText` 没有它时改走 `execCommand('copy')`） |
  | `navigator.locks` | 加载恢复（`load-recovery.ts`） | 没有时退回 `sessionStorage`，已垫 | 不用垫 |
  | `VideoEncoder`、`VideoFrame`、`AudioEncoder` | 导出 MP4（`export/mp4.ts`）、插入视频时压缩（`canShrinkVideos`），2026-12-12 起两项都裁掉了 | 产物里不再用到。真机上 `VideoEncoder` 有（11:35 复测），另两个没查 | 垫不了 |

- **编辑、批注的路径**上没有用到缺的接口，所以宿主代码不垫加密接口（整板导出 2026-12-12 起已裁掉）。`--webkit-limits` 在非安全上下文里做了拖动、新建、改文字，都正常；批注在本块没有触发。
- **诊断**：面板的「安全上下文与加密接口」逐项列出有没有。没有 `getRandomValues` 判不通过；不是安全上下文判 ℹ。

### 3.6 其他

- 诊断面板在启动出错时也要能用：外壳栏先于读示例和加载编辑器装好，每项检查单独兜住异常。改坏验证：把示例路径改错，面板照常打开，报告里各项写明失败原因并存进状态目录，测试台退出码为 1。
- 在沙箱里 `location.origin` 返回的是地址的来源，不是文档的来源。判断是否不透明要看 `self.origin`（为 `null`）。
- Chrome 里沙箱 iframe 是跨进程的 frame。测试台用 CDP 的 `Target.setAutoAttach`（flatten）给每个 target 收异常。
- `https://github.com/openartifactsai/open-artifacts` 现在访问不到（Repository not found）。阅读用的源码取自本机已有的克隆，检出 `d1bcf6a9`（Release 0.26.3）。构建产物来自 npm 包，integrity 已校验。

### 3.7 视图不能整页重载，只能跳回入口地址

依据是**读源码**，没有在真机上试过跳回入口。对照的是 Coda 客户端 `daada136`（2026-12-09）和平台文档 `coda` 仓库 `858a21f74`。

- **现象**：2026-12-11 真机验收时，「⋯ › 换一个白板」点了没反应；插件重载后视图才回到入口。说明「清掉上次打开」成功了，失效的是随后的 `location.reload()`。测试台跑在 Chrome 里，能重载，所以没测出来。
- **原因**：插件视图是宿主页里的一个框架，WKWebView 的导航规则在 `Sources/CodaUI/PluginView.swift` 第 1763 行：
  - `navigationType` 必须是 `.other`；
  - 宿主页本身只能去 `about:blank`，插件页面所在的框架只能去入口地址本身（`url == entry`），别的一律取消。
- **入口地址**：由 `Sources/CodaCore/PluginViewDocument.swift` 的 `url(_:)` 生成，形如 `coda-view://view/<入口路径>`，不带查询参数。宿主页用 `frame.src` 设一次（同文件第 94 行）。
- **会被取消的**：`location.reload()`，导航类型是 `.reload`。
- **按规则会放行的**：用脚本把地址设回入口地址，如 `location.replace(入口地址)`，导航类型是 `.other`。地址要与入口完全相同，所以页面启动时记下 `location.href`，去掉 `#` 之后的部分。
- **桥**：宿主页按「消息来自哪个框架」转发桥的调用，每次调用各自独立；入口文档每次读取时都会重新注入桥。所以框架里换成新文档后，桥应当照样能用。
- **平台文档**：`docs/plugins.md` 第 835 行「框架只能停在入口，不跳到别的页面」。桥上没有重新载入的方法；`window.coda.close()` 能关掉视图（Mac 收起侧栏，iPhone 返回）。
- **处理**：「换一个白板」和「重新打开」都改用 `location.replace(入口地址)`，见 `plugin/view/host/reload.mjs`。
  - 「换一个白板」先等 `boards/forget` 成功才跳；清不掉就不跳，栏下写明原因（和退路同一处提示；每次新的跳转开始时先收起上一次的提示、停掉计时器）。
  - 跳转发出后约 2 秒页面还在，就当作被挡了：栏下写明「没能重新载入视图。关掉白板视图再打开就行」。「换一个白板」时前面加一句「上次打开的白板已经清掉」。有 `window.coda.close` 时给「关掉视图」按钮。
  - 测试台的 `reload-stuck` 让入口地址回答 204（浏览器不换文档）来模拟被挡，核对说明和按钮。
- **构建产物里的一处**：OA 编辑器产物里原有一处 `location.reload()`，在 OA 自带服务端的 `createLocalProvider`（访问权变了时重载），Coda 里走不到。2026-12-12 起编辑器（`editor-kit/src/session.ts` 的 `connectHost`）只用我们先装好的 `window.openartifacts`，`createLocalProvider`、外壳中转、`installRuntime`、`createRuntime` 都从源码删掉了，产物里不再有 `location.reload()`；`test/reload.test.mjs` 的静态检查覆盖整个 `plugin/view/`。
- 希望平台在桥上提供重新载入视图的方法，见 [issue 草稿 6](../coda-issues/6-plugin-view-workers-and-secure-context.md) 的补充。

## 4. 只能等真机验证的

已经有真机结论的（CSP 与注入没有拦截、Worker 三种起法、存储、WebAssembly、WebGL、安全上下文、经 Coda 传输的流式响应）见上面「真机结果」。还剩：

- ~~**新的 Worker 做法在真机上**~~：11:35 复测已答，两台都通过（见「真机结果」的「11:35 复测」）。
- ~~**MP4 导出、视频压缩**~~：2026-12-12 起两项都裁掉了，不用再验证。
- **字体与样式**：经 `coda-view:` 加载字体和 `crossorigin` 样式表。白板渲染通过，字体是否全部取到没有单独检查。
- **交互**：
  - iPhone 上的手势（捏合缩放、拖动）和视图的返回手势有没有冲突；
  - 剪贴板：沙箱里没有 `allow-clipboard-*`，也不是安全上下文（第 3.5 节）；
  - ~~导出~~：整板导出 2026-12-12 起裁掉，宿主不再给 `downloads`。
- **iPhone 上的性能**：主包 2.1 MB 的解析时间、手绘风格 Worker 的耗时。
- **跳回入口地址**（第 3.7 节）：`location.replace(入口地址)` 在 Mac、iPhone 上是否放行，换成新文档后桥是否照常可用。

## 5. 与 design.md 第 11 节的对照

`docs/design.md` 第 11 节的「待实测」已按真机结果改成实测结论，出处指向本文。补充：

1. 网页存储不是「不持久」，而是一读就抛 `SecurityError`，由宿主代码垫内存实现（第 3.1 节）。
2. 第 11 节的 CSP 依据是调研时的客户端 `e560ffe52`。本块对照的是 `76b13ffb`，策略原文没有变化；真机上也没有 CSP 拦截。

## 6. 对 OA 代码的改动

写这份记录时（2026-12-10）没有：上面的问题都在宿主代码和构建脚本里解决了，构建脚本只是在产物旁多写一份 `workers.json`。2026-12-11 起 OA 代码由我们直接修改（不再做成补丁，`patches/` 已删），改动见 [vendor/open-artifacts/CHANGES.md](../../vendor/open-artifacts/CHANGES.md)。

## 7. 拆掉的测点（2026-12-12）

实测结论已经入档（上面各节），只为实测留下的脚手架拆掉了，正常使用路径不再带着它们：

- **模块的 stream 服务**（`plugin/lib/stream.mjs`，`GET /ticks`）和诊断里的「coda.serve 流式响应」一项、测试台的两个攒批反例（`stream-batched`、`stream-burst`）。流式推送现在由缓冲层的事件流天天在用，诊断里的「db 事件流（接模块）」看它连着没有。
- **「connectShell 返回 null」一项**和它依赖的观察：视图把 `window.parent` 换成先记录再转发的包装。测试台仍从宿主页这一侧检查没有 OA 外壳协议的消息（`oa-shell-messages`）。
- **能力调用的录制代理**：`runtime.mjs` 原来给每个能力包一层 Proxy，记下调用了哪些方法（`trace.calls`）、要过哪些能力（`trace.used`）、取过哪些不存在的成员（`trace.missing`）。「编辑器启动」「用我们装的运行时」两项改为看编辑器挂载、事件流收到快照、`window.openartifacts` 是我们装的、没有插件之外的请求和 CSP 拦截。
- **启动时记下渲染结果**（`recordInitialRender`）：「白板渲染」改为诊断时看画面上画出了几个元素。
- **诊断代码按需加载**：`probes.mjs` 只在从「⋯」打开「平台诊断」时才 import。

留着的（正常路径也要用，或很轻）：页面最先运行的错误收集（`window.__codaArtifacts` 的 errors、csp，诊断的「未捕获的错误」用它），Worker 包装里给每个 Worker 记的起法和消息数（Worker 包装本身是功能，记录只是几个计数），`trace.sync`、`trace.board`（db 能力本来就维护的连接状态和打开时的元素列表）。

2026-12-12 裁剪编辑器后（见 [vendor/open-artifacts/CHANGES.md](../../vendor/open-artifacts/CHANGES.md)），上面说的 4 个 Worker 只剩手绘风格（`whiteboard-looks`）一个：导出 PDF/ZIP、GIF 和视频压缩随整板导出、视频压缩一起删掉了。`workers.json` 里只列它，诊断「编辑器的 Worker」照旧按清单判定。
