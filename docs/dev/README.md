# 开发与验证

- `src/render.ts`：使用 [Mermaid ELK](https://mermaid.js.org/config/layouts.html) 做节点分层和正交走线，从 Obsidian 的 `--mermaid-*` 变量取色，从笔记主题的基础变量补齐未定义的颜色。
- `src/main.ts`：通过 [Obsidian Markdown 后处理接口](https://docs.obsidian.md/Plugins/Editor/Markdown+post+processing) 接管阅读视图的流程图。
- `src/live.ts`：通过 CodeMirror 扩展增强实时预览的 Mermaid 小组件；非流程图交给 Obsidian。
- `src/viewer.ts`：阅读视图和实时预览共用全屏查看器；通过 Pointer Events 统一处理鼠标拖动、单指平移和双指缩放。
- `tests/fixtures/computer-hardware.mmd`：验证用的 31 节点、38 连线及带文字的跨层边。

```sh
npm ci
npm run check
npm run build
npx playwright-core install --with-deps webkit
npm test
```

浏览器回归覆盖图形层级、带圆角的走线、明暗主题色、CodeMirror 小组件挂载、全屏视图与手势状态。WebKit 双指序列由测试事件模拟。构建工作流仅生成插件文件。
