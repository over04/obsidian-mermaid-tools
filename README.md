# Mermaid Layout for Obsidian

## 功能

- 把现有 `mermaid` 流程图换成分层排版：节点分层对齐，连线横平竖直，转角带圆角。
- 沿用 Obsidian 的 Mermaid 配色和字体，跟随主题的浅色、深色及 CSS 变量。
- 阅读视图和实时预览使用同一套布局；原笔记里的 Mermaid 源码保持原样。
- 点击图表进入全屏：手机双指缩放、单指拖动；桌面滚轮缩放、鼠标拖动。可一键适应屏幕或恢复原始比例。

## Git 安装

```sh
git clone https://github.com/over04/obsidian-mermaid-layout.git
cd obsidian-mermaid-layout
npm ci
npm run build
```

将 `main.js`、`manifest.json`、`styles.css` 放进 Obsidian 库的 `.obsidian/plugins/obsidian-mermaid-layout/`，在「第三方插件」中启用 **Mermaid Layout**。也可从 [Actions](https://github.com/over04/obsidian-mermaid-layout/actions) 下载构建产物。
