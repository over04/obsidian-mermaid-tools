const ns = 'http://www.w3.org/2000/svg';
const queryEvent = 'over04-cloze:query-v1';
const changeEvent = 'over04-cloze:change-v1';
type BridgeState = { enabled: boolean; hidden: boolean };
type LabelState = { hint?: string };
const zero = '\u2060';
const one = '\u2062';
const begin = '\u2063\u2064';
const end = '\u2064\u2063';

function decodeHint(hint: string | undefined) {
  try { return hint === undefined ? undefined : decodeURIComponent(hint); }
  catch { return undefined; }
}

// Reserved, zero-width delimiters survive Mermaid parsing and leave its layout unchanged.
export function prepareCloze(source: string, interactive = false) {
  const labels: LabelState[] = [];
  const clean = source.replace(/⟦cloze(?::([^⟧]*))?⟧((?:(?!⟦\/?cloze[⟧:])[\s\S])*)⟦\/cloze⟧/gu,
    (_match, hint: string | undefined, answer: string) => {
      if (!interactive || !answer) return answer;
      const bits = labels.length.toString(2).replace(/0/g, zero).replace(/1/g, one);
      labels.push({ hint: decodeHint(hint) });
      return begin + bits + end + answer + begin + end;
    });
  return { source: clean, labels };
}

type Part = { answer: SVGTSpanElement; mask: SVGGElement; id: number; name: string };
type Binding = { controller: DiagramCloze; parts: Part[] };
const bindings = new WeakMap<SVGSVGElement, Binding>();
const buttons = new WeakMap<Element, () => boolean>();

export function clozeTarget(target: Element | null | undefined) {
  const node = target?.closest('.oml-cloze-button');
  return node && buttons.has(node) && node.getAttribute('role') === 'button' ? node : undefined;
}

export function activateCloze(target: Element | null | undefined) {
  const button = clozeTarget(target);
  return button ? buttons.get(button)?.() === true : false;
}

/** Resolve SVG label hits even when the host or a theme retargets the pointer to the SVG. */
export function clozeAtPoint(svg: SVGSVGElement | null | undefined, x: number, y: number) {
  if (!svg || !Number.isFinite(x) || !Number.isFinite(y)) return;
  const binding = bindings.get(svg);
  if (!binding) return;
  const candidates = binding.parts.flatMap(({ mask }) => {
    if (!clozeTarget(mask)) return [];
    const area = mask.querySelector('.oml-cloze-mask')?.getBoundingClientRect();
    if (!area?.width || !area.height || x < area.left || x > area.right || y < area.top || y > area.bottom) return [];
    return [{ mask, distance: Math.hypot(x - (area.left + area.width / 2), y - (area.top + area.height / 2)) }];
  });
  return candidates.sort((a, b) => a.distance - b.distance)[0]?.mask;
}

export class DiagramCloze {
  private baseline: BridgeState = { enabled: false, hidden: false };
  private readonly overrides = new Map<number, boolean>();
  private readonly groups = new Set<Part[]>();
  private listening = false;

  constructor(private readonly doc: Document, private readonly sourcePath: string) {}

  private change = (event: Event) => {
    const { sourcePath, reason } = (event as CustomEvent<{ sourcePath?: string | null; reason?: string }>).detail ?? {};
    if (sourcePath != null && sourcePath !== this.sourcePath) return;
    this.refresh(reason !== 'availability');
  };

  private refresh(reset = false) {
    const detail: { sourcePath: string; state?: BridgeState } = { sourcePath: this.sourcePath };
    const EventCtor = this.doc.defaultView?.CustomEvent ?? CustomEvent;
    this.doc.dispatchEvent(new EventCtor(queryEvent, { detail }));
    const next = { enabled: detail.state?.enabled === true, hidden: detail.state?.hidden === true };
    if (reset || next.enabled !== this.baseline.enabled || next.hidden !== this.baseline.hidden) this.overrides.clear();
    this.baseline = next;
    for (const parts of this.groups) this.paint(parts);
  }

  private paint(parts: Part[]) {
    for (const { answer, mask, id, name } of parts) {
      const enabled = this.baseline.enabled;
      const hidden = enabled && (this.overrides.get(id) ?? this.baseline.hidden);
      const focused = mask.ownerDocument.activeElement === mask;
      const primary = mask.dataset.omlFirst === 'true';
      answer.classList.toggle('oml-cloze-concealed', hidden);
      if (hidden) answer.setAttribute('aria-hidden', 'true');
      else answer.removeAttribute('aria-hidden');
      mask.classList.toggle('oml-cloze-disabled', !enabled);
      mask.classList.toggle('oml-cloze-revealed', !hidden);
      // An answer spanning multiple SVG lines has one keyboard tab stop.
      for (const [attribute, value] of Object.entries({ role: 'button', tabindex: primary ? '0' : '-1',
        'aria-pressed': String(!hidden), 'aria-label': name })) {
        if (enabled) mask.setAttribute(attribute, value);
        else mask.removeAttribute(attribute);
      }
      if (!primary) mask.setAttribute('aria-hidden', 'true');
      if (!enabled && focused) mask.blur();
    }
  }

  attach(svg: SVGSVGElement, parts: Part[], passive = false): () => void {
    if (!parts.length) return () => {};
    bindings.set(svg, { controller: this, parts });
    if (passive) return () => { if (bindings.get(svg)?.parts === parts) bindings.delete(svg); };
    this.groups.add(parts);
    for (const { mask, id } of parts) buttons.set(mask, () => {
      if (!this.baseline.enabled) return false;
      this.overrides.set(id, !(this.overrides.get(id) ?? this.baseline.hidden));
      for (const group of this.groups) this.paint(group);
      return true;
    });
    if (!this.listening) {
      this.doc.addEventListener(changeEvent, this.change);
      this.listening = true;
    }
    this.refresh();
    return () => {
      this.groups.delete(parts);
      if (!this.groups.size) {
        this.doc.removeEventListener(changeEvent, this.change);
        this.listening = false;
      }
      if (bindings.get(svg)?.parts === parts) bindings.delete(svg);
      for (const { mask } of parts) buttons.delete(mask);
    };
  }
}

export function bindClozeCopy(source: SVGSVGElement, copy: SVGSVGElement, originals: Map<Element, Element>) {
  const binding = bindings.get(source);
  if (!binding) return () => {};
  const copies = new Map([...originals].map(([clone, original]) => [original, clone]));
  return binding.controller.attach(copy, binding.parts.flatMap(({ answer, mask, ...rest }) => {
    const copiedAnswer = copies.get(answer) as SVGTSpanElement | undefined;
    const copiedMask = copies.get(mask) as SVGGElement | undefined;
    copiedMask?.classList.remove('oml-cloze-editing');
    copiedMask?.removeAttribute('aria-hidden');
    return copiedAnswer && copiedMask ? [{ ...rest, answer: copiedAnswer, mask: copiedMask }] : [];
  }));
}

export function enhanceCloze(svg: SVGSVGElement, labels: LabelState[], controller?: DiagramCloze, passive = !controller): () => void {
  if (!labels.length) return () => {};
  if (!svg.getBoundingClientRect().width) {
    // Reading view may insert its section in a hidden tab or collapsed callout.
    const Resize = svg.ownerDocument.defaultView?.ResizeObserver;
    if (!Resize) return () => {};
    let dispose: (() => void) | undefined;
    const observer = new Resize(() => {
      if (!svg.getBoundingClientRect().width) return;
      observer.disconnect();
      dispose = enhanceCloze(svg, labels, controller, passive);
    });
    observer.observe(svg);
    return () => { observer.disconnect(); dispose?.(); };
  }
  const doc = svg.ownerDocument;
  const parts: Part[] = [];
  const zh = /^zh\b/i.test(doc.documentElement.lang || doc.defaultView?.navigator.language || '');
  const delimiter = new RegExp(begin + '([' + zero + one + ']*)' + end, 'g');
  for (const text of svg.querySelectorAll<SVGTextElement>('.node .label text, .edgeLabel text')) {
    if (!text.textContent?.includes(begin)) continue;
    const walker = doc.createTreeWalker(text, 4);
    const leaves: Text[] = [];
    while (walker.nextNode()) leaves.push(walker.currentNode as Text);
    let id: number | undefined;
    const pending: { answer: SVGTSpanElement; id: number }[] = [];
    for (const leaf of leaves) {
      const value = leaf.data;
      const out = doc.createDocumentFragment();
      let offset = 0;
      const add = (content: string) => {
        if (!content) return;
        if (id === undefined || !labels[id]) out.append(content);
        else {
          const span = doc.createElementNS(ns, 'tspan');
          span.textContent = content;
          out.append(span);
          pending.push({ answer: span, id });
        }
      };
      for (const match of value.matchAll(delimiter)) {
        add(value.slice(offset, match.index));
        id = match[1] ? parseInt(match[1].split(zero).join('0').split(one).join('1'), 2) : undefined;
        offset = match.index! + match[0].length;
      }
      add(value.slice(offset));
      leaf.replaceWith(out);
    }

    const layer = doc.createElementNS(ns, 'g');
    const transform = text.getAttribute('transform');
    if (transform) layer.setAttribute('transform', transform);
    text.after(layer);
    const seen = new Set<number>();
    for (const { answer, id } of pending) {
      // WebKit's getBBox() on a tspan returns the enclosing text's full box.
      // Per-character extents remain in SVG coordinates and target only this answer.
      const size = answer.getNumberOfChars();
      if (!size) continue;
      const start = answer.getExtentOfChar(0);
      let left = start.x, top = start.y, right = start.x + start.width, bottom = start.y + start.height;
      for (let index = 1; index < size; index++) {
        const char = answer.getExtentOfChar(index);
        left = Math.min(left, char.x);
        top = Math.min(top, char.y);
        right = Math.max(right, char.x + char.width);
        bottom = Math.max(bottom, char.y + char.height);
      }
      const box = { x: left, y: top, width: right - left, height: bottom - top };
      if (!(box.width > 0 && box.height > 0)) continue;
      const first = !seen.has(id);
      seen.add(id);
      const mask = doc.createElementNS(ns, 'g');
      mask.classList.add('oml-cloze-button');
      mask.dataset.omlFirst = String(first);
      const hint = first ? labels[id].hint : undefined;
      const cover = doc.createElementNS(ns, 'path');
      cover.classList.add('oml-cloze-mask');
      const pad = 2;
      cover.setAttribute('d', `M${left - pad} ${top - pad}H${right + pad}V${bottom + pad}H${left - pad}Z`);
      // A separate hit area keeps the full label clickable without painting a box.
      const underline = doc.createElementNS(ns, 'path');
      underline.classList.add('oml-cloze-line');
      underline.setAttribute('d', `M${left} ${bottom + 1}H${right}`);
      mask.append(cover, underline);
      if (hint) {
        const label = doc.createElementNS(ns, 'text');
        label.classList.add('oml-cloze-hint');
        label.setAttribute('x', String(box.x + box.width / 2));
        label.setAttribute('y', String(box.y + box.height / 2));
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('dominant-baseline', 'central');
        label.setAttribute('aria-hidden', 'true');
        label.style.fontSize = Math.min(box.height * .62, 14) + 'px';
        label.textContent = hint;
        mask.append(label);
        layer.append(mask);
        const limit = box.width - 4;
        if (label.getComputedTextLength() > limit) {
          const points = Array.from(hint);
          let lo = 0, hi = points.length;
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            label.textContent = points.slice(0, mid).join('') + '…';
            if (label.getComputedTextLength() <= limit) lo = mid;
            else hi = mid - 1;
          }
          label.textContent = points.slice(0, lo).join('') + '…';
          if (label.getComputedTextLength() > limit) label.remove();
        }
      } else layer.append(mask);
      if (passive) {
        mask.classList.add('oml-cloze-editing');
        mask.setAttribute('aria-hidden', 'true');
      }
      const name = (zh ? '切换填空' : 'Toggle cloze') + (labels[id].hint ? ': ' + labels[id].hint : '');
      parts.push({ answer, mask, id, name });
    }
  }
  return controller?.attach(svg, parts, passive) ?? (() => {});
}
