import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { editorInfoField } from 'obsidian';
import { DiagramCloze, enhanceCloze, prepareCloze } from './cloze';
import { isFlowchart, mountSvg, readPalette, renderGraph } from './render';

export interface GraphFence { from: number; to: number; source: string }
const fence = /^((?:[\t ]*>[\t ]?)*[\t ]*)(`{3,}|~{3,})([^\r\n]*)$/;
const stripIndent = (line: string, quoteDepth: number, indent: number) => {
  for (let n = 0; n < quoteDepth; n++) {
    const prefix = line.match(/^[\t ]*>[\t ]?/);
    if (prefix) line = line.slice(prefix[0].length);
  }
  return line.slice(Math.min(indent, line.match(/^[\t ]*/)![0].length));
};

export function graphFences(text: string): GraphFence[] {
  const blocks: GraphFence[] = [];
  let offset = 0;
  let pending: { from: number; marker: string; depth: number; indent: number; mermaid: boolean; lines: string[] } | undefined;
  for (const line of text.split('\n')) {
    const match = line.match(fence);
    if (!pending) {
      if (match && !(match[2][0] === '`' && match[3].includes('`'))) {
        const prefix = match[1];
        pending = { from: offset, marker: match[2], depth: prefix.split('>').length - 1,
          indent: prefix.slice(prefix.lastIndexOf('>') + 1).length, mermaid: /^mermaid(?:\s|$)/i.test(match[3].trim()), lines: [] };
      }
    } else if (match && match[2][0] === pending.marker[0] && match[2].length >= pending.marker.length && !match[3].trim()) {
      if (pending.mermaid) {
        const source = pending.lines.join('\n');
        if (isFlowchart(source)) blocks.push({ from: pending.from, to: offset + line.length, source });
      }
      pending = undefined;
    } else if (pending.mermaid) pending.lines.push(stripIndent(line, pending.depth, pending.indent));
    offset += line.length + 1;
  }
  return blocks;
}

export type ThemeListeners = Set<() => void>;
const nativeWidget = '.cm-preview-code-block.cm-lang-mermaid';
interface Rendered { output: HTMLElement; source: string; palette: string; id: number; dispose?: () => void }

export function liveExtension(themeListeners: ThemeListeners) {
  return ViewPlugin.fromClass(class {
    private blocks: GraphFence[] = [];
    private readonly nodes = new Map<HTMLElement, Rendered>();
    private readonly observer: MutationObserver;
    private frame: number | undefined;
    private count = 0;
    private destroyed = false;
    private schedule = () => {
      if (this.frame !== undefined || this.destroyed) return;
      this.frame = this.view.dom.ownerDocument.defaultView?.requestAnimationFrame(() => {
        this.frame = undefined;
        this.draw();
      });
    };

    constructor(private readonly view: EditorView) {
      this.readDoc();
      this.observer = new MutationObserver(records => {
        if (records.some(record => record.target.nodeType === 1 &&
          !(record.target as Element).closest('.oml-live-output') &&
          [...record.addedNodes, ...record.removedNodes].some(node =>
            node.nodeType !== 1 || !(node as Element).matches('[data-oml-color-probe], .oml-live-output')))) this.schedule();
      });
      this.observer.observe(view.contentDOM, { childList: true, subtree: true });
      themeListeners.add(this.schedule);
      this.schedule();
    }
    private readDoc(): void {
      this.blocks = graphFences(this.view.state.doc.toString());
    }
    update(update: ViewUpdate): void {
      if (update.docChanged) this.readDoc();
      if (update.docChanged || update.viewportChanged || update.selectionSet) this.schedule();
    }
    private remove(widget: HTMLElement): void {
      const existing = this.nodes.get(widget);
      this.nodes.delete(widget);
      existing?.dispose?.();
      existing?.output.remove();
      widget.classList.remove('oml-live-ready');
    }
    private draw(): void {
      const seen = new Set<HTMLElement>();
      if (this.blocks.length > 0) {
        for (const widget of this.view.contentDOM.querySelectorAll<HTMLElement>(nativeWidget)) {
          if (widget.closest('.cm-content') !== this.view.contentDOM) continue;
          let position: number;
          try { position = this.view.posAtDOM(widget); } catch { continue; }
          const block = this.blocks.find(candidate => candidate.from <= position && position <= candidate.to);
          if (!block) continue;
          seen.add(widget);
          const existing = this.nodes.get(widget);
          const palette = readPalette(widget);
          const key = JSON.stringify(palette);
          if (existing?.source === block.source && existing.palette === key) continue;
          const output = existing?.output ?? widget.ownerDocument.createElement('div');
          output.classList.add('oml-live-output', 'oml-flowchart');
          const id = ++this.count;
          const next: Rendered = { output, source: block.source, palette: key, id, dispose: existing?.dispose };
          this.nodes.set(widget, next);
          const cloze = prepareCloze(block.source, true);
          void renderGraph(cloze.source, palette).then(svg => {
            if (this.destroyed || this.nodes.get(widget)?.id !== id || !this.view.contentDOM.contains(widget)) return;
            next.dispose?.();
            const diagram = mountSvg(output, svg);
            if (!output.isConnected) widget.append(output);
            const path = editorInfoField && this.view.state.field(editorInfoField, false)?.file?.path;
            const controller = path && cloze.labels.length ? new DiagramCloze(diagram.ownerDocument, path) : undefined;
            next.dispose = enhanceCloze(diagram, cloze.labels, controller, true);
            widget.classList.add('oml-live-ready');
            this.view.requestMeasure();
          }).catch(() => {
            if (this.nodes.get(widget)?.id === id) this.remove(widget);
          });
        }
      }
      for (const widget of this.nodes.keys()) if (!seen.has(widget)) this.remove(widget);
    }
    destroy(): void {
      this.destroyed = true;
      this.observer.disconnect();
      themeListeners.delete(this.schedule);
      if (this.frame !== undefined) this.view.dom.ownerDocument.defaultView?.cancelAnimationFrame(this.frame);
      for (const widget of this.nodes.keys()) this.remove(widget);
    }
  });
}
