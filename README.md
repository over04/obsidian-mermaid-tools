# Mermaid Tools for Obsidian

## 功能

- 把现有 `mermaid` 流程图换成分层排版：节点分层对齐，连线横平竖直，转角带圆角。直接连接的子图居中对齐，保留各自的方向。
- 沿用 Obsidian 的 Mermaid 配色和字体，跟随主题的浅色、深色及 CSS 变量。
- 阅读视图和实时预览使用同一套布局；原笔记里的 Mermaid 源码保持原样。
- 点击图表进入全屏：手机双指缩放、单指拖动；桌面滚轮缩放、鼠标拖动。可一键适应屏幕或恢复原始比例。

- 配合 [Cloze](https://github.com/over04/obsidian-cloze-plugin)，在阅读视图和全屏中点按流程图的节点或箭头标签来显示填空答案。隐藏时只显示下划线；阅读与全屏同步显隐，布局保持不变。实时预览保留答案并用下划线标记填空。

```mermaid
flowchart LR
  A["⟦cloze⟧中央处理器⟦/cloze⟧"] -->|"⟦cloze:%E6%8F%90%E7%A4%BA⟧数据总线⟦/cloze⟧"| B["内存"]
```

## Git 安装

```sh
git clone https://github.com/over04/obsidian-mermaid-tools.git
cd obsidian-mermaid-tools
npm ci
npm run build
```

将 `main.js`、`manifest.json`、`styles.css` 放进 Obsidian 库的 `.obsidian/plugins/obsidian-mermaid-layout/`，在「第三方插件」中启用 **Mermaid Tools**。也可从 [Actions](https://github.com/over04/obsidian-mermaid-tools/actions) 下载构建产物。
