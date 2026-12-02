import { activateCloze, bindClozeCopy, clozeAtPoint, clozeTarget } from './cloze';

type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const center = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const interactive = 'a, button, input, select, textarea, [role="button"], [role="link"], [onclick], [contenteditable="true"]';
const host = '.oml-flowchart, .oml-render, .mermaid, .block-language-mermaid';
const surface = '.markdown-preview-view, .markdown-source-view.is-live-preview';
let diagramId = 0;

function cloneDiagram(source: SVGSVGElement) {
  const clone = source.cloneNode(true) as SVGSVGElement;
  const originals = [source, ...source.querySelectorAll('*')];
  const copies = [clone, ...clone.querySelectorAll('*')];
  const originalsByCopy = new Map(copies.map((copy, index) => [copy, originals[index]]));
  const prefix = 'oml-viewer-' + ++diagramId + '-';
  const ids = new Map(copies.flatMap((node, index) => node.id ? [[node.id, prefix + index]] : []));
  const replaceRefs = (value: string) => value.replace(/url\(\s*(["']?)#([^\s"')]+)\1\s*\)/g,
    (match, _quote: string, id: string) => ids.has(id) ? 'url(#' + ids.get(id) + ')' : match);
  const cssIds = [...ids.keys()].sort((a, b) => b.length - a.length)
    .map(id => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  for (const node of copies) {
    if (node.id) node.id = ids.get(node.id)!;
    for (const attribute of Array.from(node.attributes)) {
      const value = attribute.value;
      let rewritten = replaceRefs(value);
      if (attribute.localName === 'href' && node.localName !== 'a' && value.startsWith('#')) {
        const target = ids.get(value.slice(1));
        if (target) rewritten = '#' + target;
      }
      if (attribute.name === 'aria-labelledby' || attribute.name === 'aria-describedby') {
        rewritten = value.split(/\s+/).map(id => ids.get(id) ?? id).join(' ');
      }
      if (rewritten !== value) attribute.value = rewritten;
    }
    if (node.localName === 'style' && cssIds) {
      node.textContent = replaceRefs(node.textContent ?? '')
        .replace(new RegExp('#(' + cssIds + ')(?![\\w-])', 'g'), (_, id: string) => '#' + ids.get(id));
    }
  }
  return { clone, originalsByCopy };
}

function closestTarget(event: Event): Element | null {
  const target = event.target as Node | null;
  return target?.nodeType === 1 ? target as Element : target?.parentElement ?? null;
}

class Viewer {
  private readonly dialog: HTMLDialogElement;
  private readonly stage: HTMLDivElement;
  private readonly content: HTMLDivElement;
  private readonly readout: HTMLOutputElement;
  private readonly observer: ResizeObserver;
  private readonly disposeCloze: () => void;
  private width: number;
  private height: number;
  private scale = 1;
  private minScale = .005;
  private offset: Point = { x: 0, y: 0 };
  private fitted = true;
  private dragging = false;
  private pointerStart: Point | undefined;
  private suppressClick = false;
  private readonly pointers = new Map<number, Point>();

  constructor(source: SVGSVGElement, private readonly finished: () => void) {
    const doc = source.ownerDocument;
    const box = source.getBoundingClientRect();
    const viewBox = source.viewBox?.baseVal;
    this.width = viewBox?.width || box.width || 300;
    this.height = viewBox?.height || box.height || 200;
    this.dialog = doc.createElement('dialog');
    this.dialog.className = 'oml-viewer';
    this.dialog.setAttribute('aria-label', 'Mermaid');
    this.stage = doc.createElement('div');
    this.stage.className = 'oml-viewer-stage';
    this.stage.tabIndex = 0;
    this.stage.setAttribute('aria-label', 'Mermaid diagram');
    this.content = doc.createElement('div');
    this.content.className = 'oml-viewer-diagram mermaid';
    this.content.style.width = this.width + 'px';
    this.content.style.height = this.height + 'px';
    const { clone, originalsByCopy } = cloneDiagram(source);
    this.content.append(clone);
    this.disposeCloze = bindClozeCopy(source, clone, originalsByCopy);
    this.stage.append(this.content);
    const controls = doc.createElement('div');
    controls.className = 'oml-viewer-controls';
    const zh = /^zh\b/i.test(doc.documentElement.lang || doc.defaultView?.navigator.language || '');
    const button = (text: string, label: string, action: () => void) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.textContent = text;
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.addEventListener('click', action);
      controls.append(btn);
    };
    button('−', zh ? '缩小' : 'Zoom out', () => this.zoomFromCenter(1 / 1.25));
    button('+', zh ? '放大' : 'Zoom in', () => this.zoomFromCenter(1.25));
    button(zh ? '适应' : 'Fit', zh ? '适应屏幕' : 'Fit to screen', () => this.fit());
    button('1:1', zh ? '原始比例' : 'Actual size', () => { this.fitted = false; this.recenter(1); });
    this.readout = doc.createElement('output');
    this.readout.setAttribute('aria-live', 'off');
    controls.append(this.readout);
    button('×', zh ? '关闭' : 'Close', () => this.close());
    this.dialog.append(this.stage, controls);
    this.dialog.addEventListener('cancel', event => { event.preventDefault(); this.close(); });
    this.stage.addEventListener('pointerdown', event => this.down(event));
    this.stage.addEventListener('pointermove', event => this.move(event));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.stage.addEventListener(type, event => this.up(event));
    }
    // An un-captured mouse can leave the stage before a drag crosses the threshold.
    this.stage.addEventListener('pointerleave', event => {
      if (!this.dragging && event.pointerType === 'mouse') this.up(event);
    });
    this.stage.addEventListener('wheel', event => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 200 : 1);
      const point = this.localPoint(event);
      this.zoom(Math.exp(-Math.max(-220, Math.min(220, pixels)) * .003), point, point);
    }, { passive: false });
    this.stage.addEventListener('dragstart', event => event.preventDefault());
    this.stage.addEventListener('click', event => {
      if (this.suppressClick && event.detail !== 0) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (this.activateCloze(event)) return;
      const target = closestTarget(event)?.closest(interactive);
      if (!target || !clone.contains(target)) return;
      const original = originalsByCopy.get(target);
      if (!original?.isConnected) return; // A simple cloned anchor can still navigate normally.
      event.preventDefault();
      event.stopPropagation();
      // Activate the original link/handler with the note's own link context intact.
      const Mouse = doc.defaultView?.MouseEvent ?? MouseEvent;
      original.dispatchEvent(new Mouse('click', {
        bubbles: true, cancelable: true, view: doc.defaultView, detail: event.detail,
        ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey,
      }));
    }, true);
    this.stage.addEventListener('keydown', event => {
      if (event.target !== this.stage) return;
      if (event.key === '+' || event.key === '=') this.zoomFromCenter(1.25);
      else if (event.key === '-') this.zoomFromCenter(1 / 1.25);
      else if (event.key === '0') this.fit();
      else if (event.key.startsWith('Arrow')) {
        this.fitted = false;
        this.offset.x += event.key === 'ArrowLeft' ? 48 : event.key === 'ArrowRight' ? -48 : 0;
        this.offset.y += event.key === 'ArrowUp' ? 48 : event.key === 'ArrowDown' ? -48 : 0;
        this.paint();
      } else return;
      event.preventDefault();
    });
    doc.body.append(this.dialog);
    this.dialog.showModal();
    this.stage.focus({ preventScroll: true });
    this.fit();
    this.observer = new ResizeObserver(() => { if (this.fitted) this.fit(); });
    this.observer.observe(this.stage);
  }

  close() {
    this.observer.disconnect();
    this.disposeCloze();
    this.dialog.close();
    this.dialog.remove();
    this.finished();
  }

  hitCloze(event: Event, point?: { clientX: number; clientY: number }) {
    const target = closestTarget(event);
    if (!target || !this.stage.contains(target)) return;
    return clozeTarget(target) ?? (point && clozeAtPoint(this.content.querySelector('svg'), point.clientX, point.clientY));
  }

  activateCloze(event: Event) {
    const target = this.hitCloze(event);
    return !!target && toggleCloze(event, target);
  }

  private localPoint(event: MouseEvent): Point {
    const bounds = this.stage.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  private paint() {
    this.content.style.transform = 'translate3d(' + this.offset.x + 'px,' + this.offset.y + 'px,0) scale(' + this.scale + ')';
    this.readout.value = Math.round(this.scale * 100) + '%';
  }

  private recenter(scale: number) {
    this.scale = scale;
    this.offset = { x: (this.stage.clientWidth - this.width * scale) / 2, y: (this.stage.clientHeight - this.height * scale) / 2 };
    this.paint();
  }

  private fit() {
    const scale = Math.max(.0001, Math.min((this.stage.clientWidth - 24) / this.width, (this.stage.clientHeight - 24) / this.height, 4));
    this.fitted = true;
    this.minScale = Math.min(.1, scale / 2);
    this.recenter(scale);
  }

  private zoomFromCenter(factor: number) {
    const point = { x: this.stage.clientWidth / 2, y: this.stage.clientHeight / 2 };
    this.zoom(factor, point, point);
  }

  private zoom(factor: number, from: Point, to: Point) {
    const next = Math.max(this.minScale, Math.min(8, this.scale * factor));
    const ratio = next / this.scale;
    this.offset = { x: to.x - (from.x - this.offset.x) * ratio, y: to.y - (from.y - this.offset.y) * ratio };
    this.scale = next;
    this.fitted = false;
    this.paint();
  }

  private down(event: PointerEvent) {
    if (event.button !== 0 || this.pointers.size >= 2) return;
    const point = this.localPoint(event);
    if (this.pointers.size === 0) {
      this.suppressClick = false;
      this.pointerStart = point;
    }
    this.pointers.set(event.pointerId, point);
    if (this.pointers.size === 2) {
      this.dragging = true;
      this.suppressClick = true;
      for (const id of this.pointers.keys()) this.capture(id);
    }
  }

  private capture(id: number) {
    try { this.stage.setPointerCapture(id); } catch { /* Released before capture. */ }
  }

  private move(event: PointerEvent) {
    const before = this.pointers.get(event.pointerId);
    if (!before) return;
    const point = this.localPoint(event);
    this.pointers.set(event.pointerId, point);
    if (this.pointers.size === 2) {
      const other = [...this.pointers.entries()].find(([id]) => id !== event.pointerId)![1];
      const beforeDistance = distance(before, other);
      if (beforeDistance > 0.5 && distance(point, other) > 0.5) {
        this.zoom(distance(point, other) / beforeDistance, center(before, other), center(point, other));
      }
      return;
    }
    if (!this.dragging && this.pointerStart) {
      if (distance(this.pointerStart, point) < 5) return;
      this.dragging = true;
      this.suppressClick = true;
      this.capture(event.pointerId);
    }
    this.fitted = false;
    this.offset.x += point.x - before.x;
    this.offset.y += point.y - before.y;
    this.paint();
  }

  private up(event: PointerEvent) {
    // Touch implicitly captures its original SVG target; promoting to the stage
    // produces a lostpointercapture from that descendant, not a released finger.
    if (event.type === 'lostpointercapture' && event.target !== this.stage) return;
    if (!this.pointers.delete(event.pointerId)) return;
    if (!this.pointers.size) {
      this.dragging = false;
      this.pointerStart = undefined;
    }
  }
}

function toggleCloze(event: Event, target: Element | undefined) {
  if (!activateCloze(target)) return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

export function enableViewer(doc: Document): () => void {
  let viewer: Viewer | undefined;
  let touch: { id: number; x: number; y: number; startTime: number; target: SVGSVGElement | Element } | undefined;
  const getDiagram = (event: Event): SVGSVGElement | undefined => {
    if (event.defaultPrevented || viewer) return;
    const target = closestTarget(event);
    const wrapper = target?.closest(host);
    if (!target || !wrapper?.closest(surface) || target.closest(interactive)?.closest(host)) return;
    const svg = wrapper.querySelector<SVGSVGElement>(':scope > svg');
    if (!svg?.isConnected || (target !== wrapper && !svg.contains(target))) return;
    const selection = doc.getSelection();
    if (selection && !selection.isCollapsed && selection.focusNode && wrapper.contains(selection.focusNode)) return;
    return svg;
  };
  const open = (event: Event, svg: SVGSVGElement) => {
    event.preventDefault();
    event.stopPropagation();
    viewer = new Viewer(svg, () => { viewer = undefined; });
  };
  type ClientPoint = { clientX: number; clientY: number };
  const capture = doc.defaultView ?? doc;
  const inlineCloze = (event: Event, point?: ClientPoint) => {
    const target = closestTarget(event);
    const wrapper = target?.closest(host);
    // A registered interactive label is the capability. Live Preview labels are passive.
    return clozeTarget(target) ?? (point && wrapper && clozeAtPoint(
      wrapper.querySelector<SVGSVGElement>(':scope > svg'), point.clientX, point.clientY)) ?? undefined;
  };
  const hit = (event: Event, point?: ClientPoint) =>
    viewer ? viewer.hitCloze(event, point) : inlineCloze(event, point);
  let pointer: { id: number; x: number; y: number; target: Element; moved: boolean } | undefined;
  let consumed: { x: number; y: number; time: number } | undefined;
  const remember = (event: Event, point: ClientPoint) => {
    consumed = { x: point.clientX, y: point.clientY, time: event.timeStamp };
  };
  const modifier = (event: MouseEvent) => event.altKey || event.shiftKey || event.metaKey || event.ctrlKey;
  const press = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || event.button !== 0 || modifier(event)) return;
    consumed = undefined;
    const target = hit(event, event);
    pointer = target ? { id: event.pointerId, x: event.clientX, y: event.clientY, target, moved: false } : undefined;
  };
  const travel = (event: PointerEvent) => {
    if (pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= 5)
      pointer.moved = true;
  };
  const release = (event: PointerEvent) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    travel(event);
    const previous = pointer;
    pointer = undefined;
    remember(event, event);
    if (!previous.moved && !modifier(event) && hit(event, event) === previous.target) activateCloze(previous.target);
    // Don't stop pointerup: the fullscreen viewer still has to release pointer capture.
  };
  const abort = (event: PointerEvent) => { if (pointer?.id === event.pointerId) pointer = undefined; };
  const click = (event: MouseEvent) => {
    if (event.button !== 0 || modifier(event)) return;
    if (event.detail !== 0 && consumed && event.timeStamp - consumed.time >= 0 &&
        event.timeStamp - consumed.time < 550 && Math.hypot(event.clientX - consumed.x, event.clientY - consumed.y) < 12) {
      consumed = undefined;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // Fullscreen mouse/pen events are handled on pointerup. The stage still owns
    // its click fallback and drag guard, including non-cloze links.
    if (!viewer && toggleCloze(event, hit(event, event))) return;
    const svg = getDiagram(event);
    if (svg) open(event, svg);
  };
  const key = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!event.repeat) toggleCloze(event, clozeTarget(closestTarget(event)));
    else if (clozeTarget(closestTarget(event))) event.preventDefault();
  };
  // Mobile WebKit does not always emit click on SVG descendants. Recognize
  // a stationary, single-contact tap, cancelling native handling only then.
  const start = (event: TouchEvent) => {
    const first = event.touches[0];
    const target = event.touches.length === 1 && (hit(event, first) ?? (!viewer && getDiagram(event)));
    touch = target ? { id: first.identifier, x: first.clientX, y: first.clientY, startTime: event.timeStamp, target } : undefined;
  };
  const stay = (point: Touch | undefined) => !!point && !!touch &&
    point.identifier === touch.id && distance({ x: point.clientX, y: point.clientY }, touch) < 9;
  const cancel = () => { touch = undefined; };
  const move = (event: TouchEvent) => {
    if (event.touches.length !== 1 || !stay(event.touches[0])) cancel();
  };
  const end = (event: TouchEvent) => {
    const candidate = touch && !event.touches.length && event.changedTouches.length === 1 &&
      event.timeStamp - touch.startTime <= 500 && stay(event.changedTouches[0]) ? touch.target : undefined;
    cancel();
    if (!candidate) return;
    const point = event.changedTouches[0];
    if (hit(event, point) === candidate) {
      if (toggleCloze(event, candidate)) remember(event, point);
    } else if (!viewer) {
      const svg = getDiagram(event);
      if (svg === candidate) open(event, svg);
    }
  };
  capture.addEventListener('pointerdown', press as EventListener, true);
  capture.addEventListener('pointermove', travel as EventListener, true);
  capture.addEventListener('pointerup', release as EventListener, true);
  capture.addEventListener('pointercancel', abort as EventListener, true);
  capture.addEventListener('click', click as EventListener, true);
  doc.addEventListener('keydown', key, true);
  doc.addEventListener('touchstart', start, { capture: true, passive: true });
  doc.addEventListener('touchmove', move, { capture: true, passive: true });
  doc.addEventListener('touchcancel', cancel, true);
  doc.addEventListener('touchend', end, { capture: true, passive: false });
  return () => {
    capture.removeEventListener('pointerdown', press as EventListener, true);
    capture.removeEventListener('pointermove', travel as EventListener, true);
    capture.removeEventListener('pointerup', release as EventListener, true);
    capture.removeEventListener('pointercancel', abort as EventListener, true);
    capture.removeEventListener('click', click as EventListener, true);
    doc.removeEventListener('keydown', key, true);
    doc.removeEventListener('touchstart', start, true);
    doc.removeEventListener('touchmove', move, true);
    doc.removeEventListener('touchcancel', cancel, true);
    doc.removeEventListener('touchend', end, true);
    viewer?.close();
  };
}
