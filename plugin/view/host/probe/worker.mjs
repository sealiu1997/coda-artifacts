// 诊断用的模块 Worker：回报自己的地址和 WebAssembly 是否可用。
postMessage({ ok: true, url: import.meta.url, wasm: typeof WebAssembly === 'object' });
