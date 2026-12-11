// 重新载入视图（「重新打开」「换一个白板」共用）：用脚本把地址设回入口地址，不整页重载（reload）。
// Coda 客户端只放行插件框架里 navigationType 为 .other、地址正好是入口地址的导航（docs/spike/platform-findings.md 第 3.7 节）；
// 整页重载的导航类型是 .reload，会被取消，页面什么都不变。入口地址在页面启动时记下（去掉 # 之后的部分）。
// 跳转发出后约 2 秒页面还在，就是被挡了：交给外壳写明「关掉白板视图再打开」，有 window.coda.close 时给「关掉视图」。
// 「换一个白板」清不掉上次打开时不跳，原因和退路用同一个提示区。每次新的「重新打开」「换一个白板」开始时取一个递增的序号，
// 先收起上一次的提示、停掉它的计时器；被后来的操作取代的「换一个白板」，forget 回来后什么都不做。
// 启动停下时外壳栏下的「重新载入」也走 reopen()。

/** 跳转发出后等多久，页面还在就算没跳成。 */
export const STUCK_MS = 2000;

/** 入口地址：启动时的 location.href 去掉 # 之后的部分。 */
export const entryOf = (href) => href.split('#')[0];

/** 有 window.coda.close 时回答关掉视图的函数，否则为 null（不显示「关掉视图」）。 */
export const closeOf = (coda) => (typeof coda?.close === 'function' ? () => coda.close() : null);

/**
 * 跳转被挡时外壳显示的说明：`forgotten` 为真（「换一个白板」已经清掉上次打开）时先写这一句。
 * `close`：有 window.coda.close 时是关掉视图的函数，否则为 null（不显示按钮）。
 */
export function stuckNotice({ forgotten, coda }) {
  return {
    text: `${forgotten ? '上次打开的白板已经清掉。' : ''}没能重新载入视图。关掉白板视图再打开就行。`,
    close: closeOf(coda),
  };
}

/**
 * 重新载入的控制：`show({ text, close })` 显示提示（close 为 null 时不给按钮），`show(null)` 收起。回答：
 * - reopen()：跳回入口；
 * - switchBoard(forget)：先等 forget() 清掉这个会话的「上次打开」，清掉了才跳回入口；清不掉就不跳，提示写明原因。
 */
export function reloader({ location, entry, coda, show, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let latest = 0; // 最新一次操作的序号
  const start = () => {
    clearTimer(timer);
    timer = null;
    show(null);
    return ++latest;
  };
  const jump = (forgotten) => {
    location.replace(entry);
    timer = setTimer(() => {
      timer = null;
      show(stuckNotice({ forgotten, coda }));
    }, STUCK_MS);
  };
  return {
    reopen() {
      start();
      jump(false);
    },
    async switchBoard(forget) {
      const mine = start();
      try {
        await forget();
      } catch (error) {
        if (mine !== latest) return;
        show({ text: `没能清掉上次打开的白板，没有换：${error?.message ?? error}`, close: null });
        return;
      }
      if (mine !== latest) return;
      jump(true);
    },
  };
}
