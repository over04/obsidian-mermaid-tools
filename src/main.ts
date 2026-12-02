import { MarkdownRenderChild, MarkdownView, Plugin, loadMermaid } from 'obsidian';
import { isFlowchart, mountSvg, readPalette, renderGraph } from './render';
import { liveExtension } from './live';
import { enableViewer } from './viewer';
import { DiagramCloze, enhanceCloze, prepareCloze } from './cloze';

let nativeId = 0;
type Refreshable = () => void;

class Diagram extends MarkdownRenderChild {
  private generation = 0;
  private fingerprint = '';
  private cancelInsertion?: () => void;
  private disposeCloze?: () => void;
  private readonly cloze: DiagramCloze;

  constructor(el: HTMLElement, private readonly source: string, private readonly themeListeners: Set<Refreshable>, sourcePath: string) {
    super(el);
    this.cloze = new DiagramCloze(el.ownerDocument, sourcePath);
  }
  private refresh = () => {
    const el = this.containerEl;
    if (!el.isConnected) {
      // Obsidian post-processes detached Reading view sections before inserting them.
      // Detached nodes cannot inherit the pane's theme variables.
      this.cancelInsertion ??= el.onNodeInserted(() => {
        this.cancelInsertion = undefined;
        this.refresh();
      }, true);
      return;
    }
    this.cancelInsertion?.();
    this.cancelInsertion = undefined;
    void this.render();
  };

  onload(): void {
    this.containerEl.classList.add('oml-render');
    this.themeListeners.add(this.refresh);
    this.refresh();
  }

  onunload(): void {
    this.generation++;
    this.cancelInsertion?.();
    this.cancelInsertion = undefined;
    this.fingerprint = '';
    this.themeListeners.delete(this.refresh);
    this.disposeCloze?.();
  }

  private async render(): Promise<void> {
    const el = this.containerEl;
    const palette = readPalette(el);
    const fingerprint = JSON.stringify(palette);
    if (this.fingerprint === fingerprint) return;
    this.fingerprint = fingerprint;
    const current = ++this.generation;
    try {
      try {
        const clozes = prepareCloze(this.source, true);
        const output = await renderGraph(clozes.source, palette);
        if (current !== this.generation) return;
        this.disposeCloze?.();
        const svg = mountSvg(el, output);
        el.classList.add('oml-flowchart');
        this.disposeCloze = enhanceCloze(svg, clozes.labels, this.cloze);
      } catch {
        // A flowchart outside ELK's supported subset can still use Obsidian's native renderer.
        const loaded = await loadMermaid();
        const native = loaded.default ?? loaded;
        const output = await native.render('oml-native-' + ++nativeId, prepareCloze(this.source).source);
        if (current !== this.generation) return;
        el.classList.remove('oml-flowchart');
        el.classList.add('mermaid');
        el.innerHTML = output.svg;
        output.bindFunctions?.(el);
      }
    } catch {
      if (current !== this.generation) return;
      const code = el.ownerDocument.createElement('pre');
      code.textContent = this.source;
      code.setAttribute('aria-label', 'Mermaid source');
      el.replaceChildren(code);
    }
  }
}

export default class MermaidLayout extends Plugin {
  private readonly themeListeners = new Set<Refreshable>();

  onload(): void {
    this.register(enableViewer(document));
    const popouts = new Map<Window, () => void>();
    this.registerEvent(this.app.workspace.on('window-open', (_workspaceWindow, win) => {
      if (!popouts.has(win)) popouts.set(win, enableViewer(win.document));
    }));
    this.registerEvent(this.app.workspace.on('window-close', (_workspaceWindow, win) => {
      popouts.get(win)?.();
      popouts.delete(win);
    }));
    this.register(() => { for (const dispose of popouts.values()) dispose(); });
    this.registerMarkdownPostProcessor((container, ctx) => {
      for (const code of Array.from(container.querySelectorAll('pre > code.language-mermaid'))) {
        const source = code.textContent?.replace(/\n$/, '') ?? '';
        if (!isFlowchart(source) || !code.parentElement) continue;
        const output = container.ownerDocument.createElement('div');
        output.classList.add('block-language-mermaid');
        code.parentElement.replaceWith(output);
        ctx.addChild(new Diagram(output, source, this.themeListeners, ctx.sourcePath));
      }
    }, -100);
    this.registerEditorExtension(liveExtension(this.themeListeners));
    this.registerEvent(this.app.workspace.on('css-change', () => {
      for (const refresh of this.themeListeners) refresh();
    }));
    this.app.workspace.onLayoutReady(() => {
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        if (leaf.view instanceof MarkdownView && leaf.view.getMode() === 'preview') {
          leaf.view.previewMode.rerender(true);
        }
      }
    });
  }
}
