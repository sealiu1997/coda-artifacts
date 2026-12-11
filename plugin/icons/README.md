# 图标

- `coda-artifacts.svg`：商店图标的源文件。
  - 2026-12-12 由 Gemini（Gemini 4 Neon）按我们写的要求画成：几张叠放的卡片，最上面一张有一笔波浪线和一个小火花，表示「人和 agent 一起做出来的作品」。
  - 原创图形，随插件以 MIT 许可分发。
- `coda-artifacts.pdf`：由 SVG 转成的矢量 PDF，清单顶层的 `icon.light` 指向它。
  - Coda 把它画在白色圆角方块上，四周各留 18% 的边距；深色外观下也是白底。
  - PDF 不能超过 32 KiB（Coda 对图标的限制）。现在约 3.4 KB，里面没有位图。

改了 SVG 之后，要重新生成 PDF。这是开发时用的步骤，不是构建或运行的依赖。

做法：用 Chrome 无界面模式把 SVG 打印成 100×100 pt 的 PDF。页面要写 `<title>`，否则 PDF 的元数据里会记下临时文件的路径。

```sh
cd plugin/icons
tmp=$(mktemp -d)
{ printf '<!doctype html><meta charset="utf-8"><title>Coda Artifacts</title>'
  printf '<style>@page{size:100pt 100pt;margin:0}body{margin:0}svg{display:block;width:100pt;height:100pt}</style>'
  cat coda-artifacts.svg; } > "$tmp/icon.html"
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --no-pdf-header-footer \
  --user-data-dir="$tmp/profile" --print-to-pdf="$PWD/coda-artifacts.pdf" "file://$tmp/icon.html"
rm -rf "$tmp"
```
