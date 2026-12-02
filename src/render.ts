import mermaid, { type MermaidConfig } from 'mermaid';
import { needsCompoundLayout } from './compound';

export interface Palette {
  dark: boolean;
  surface: string;
  node: string;
  border: string;
  text: string;
  line: string;
  alt: string;
  font: string;
}

const fallbacks = {
  light: { surface: '#ffffff', node: '#f4f4f4', border: '#d2d2d2', text: '#222222', line: '#797979', alt: '#ebebeb' },
  dark: { surface: '#1e1e1e', node: '#262626', border: '#505050', text: '#e4e4e4', line: '#a0a0a0', alt: '#303030' },
};

// Resolve custom properties at the diagram, including snippets and pop-out themes.
// Canvas normalizes CSS Color 4 / rgba colors into the hex Mermaid's theme engine uses.
export function readPalette(container: HTMLElement): Palette {
  const doc = container.ownerDocument;
  const view = doc.defaultView;
  const dark = doc.body.classList.contains('theme-dark');
  const defaults = dark ? fallbacks.dark : fallbacks.light;
  const probe = doc.createElement('span');
  probe.hidden = true;
  probe.setAttribute('data-oml-color-probe', '');
  container.append(probe);
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const normalize = (tokens: string[], fallback: string, on = '#ffffff') => {
    let value = fallback;
    for (const name of tokens) {
      if (view?.getComputedStyle(probe).getPropertyValue(name).trim()) {
        probe.style.color = 'var(' + name + ')';
        value = view.getComputedStyle(probe).color || fallback;
        break;
      }
    }
    if (!context) return fallback;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = on;
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = fallback;
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    return '#' + Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), channel => channel.toString(16).padStart(2, '0')).join('');
  };
  try {
    const surface = normalize(['--mermaid-background', '--background-primary'], defaults.surface, defaults.surface);
    return { dark, surface,
      node: normalize(['--mermaid-surface', '--mermaid-node-background', '--background-secondary'], defaults.node, surface),
      border: normalize(['--mermaid-border-color', '--mermaid-node-border', '--background-modifier-border'], defaults.border, surface),
      text: normalize(['--mermaid-text-color', '--text-normal'], defaults.text, surface),
      line: normalize(['--mermaid-line-color', '--text-muted'], defaults.line, surface),
      alt: normalize(['--mermaid-surface-alt', '--background-secondary-alt', '--background-secondary'], defaults.alt, surface),
      font: view?.getComputedStyle(container).getPropertyValue('--font-mermaid').trim() || view?.getComputedStyle(container).getPropertyValue('--font-text').trim() || 'system-ui, sans-serif',
    };
  } finally { probe.remove(); }
}

// The normal and legacy spellings use the same layout; frontmatter and comments stay intact.
export function isFlowchart(source: string): boolean {
  const header = source.replace(/^\uFEFF/, '').trimStart().replace(/^---[\t ]*\r?\n[\s\S]*?^---[\t ]*(?:\r?\n|$)/m, '');
  return /^(?:graph|flowchart(?:-elk|-v2)?)\b/i.test(header
    .replace(/^(?:\s*%%\{[\s\S]*?\}%%|\s*%%[^\r\n]*)*/u, '').trimStart());
}

let tail: Promise<unknown> = Promise.resolve();
let sequence = 0;
const renderPrefix = 'obsidian-mermaid-layout-' + Math.random().toString(36).slice(2, 9);

export function renderGraph(source: string, palette: Palette): Promise<string> {
  const job = tail.then(async () => {
    const makeConfig = (compound: boolean): MermaidConfig => ({
      startOnLoad: false, securityLevel: 'strict', htmlLabels: false, suppressErrorRendering: true,
      maxTextSize: 50000, maxEdges: 500, layout: compound ? 'dagre' : 'elk', look: 'classic', theme: 'base',
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering',
        'layout', 'theme', 'themeVariables', 'themeCSS', 'htmlLabels', 'flowchart'],
      fontFamily: palette.font,
      elk: { mergeEdges: false, nodePlacementStrategy: 'NETWORK_SIMPLEX' },
      flowchart: { nodeSpacing: 34, rankSpacing: 46, padding: 12, diagramPadding: 14, curve: 'rounded', useMaxWidth: false, ...(compound ? { wrappingWidth: 400 } : {}) },
      themeVariables: {
        darkMode: palette.dark, background: palette.surface, primaryColor: palette.node, mainBkg: palette.node,
        primaryBorderColor: palette.border, nodeBorder: palette.border, primaryTextColor: palette.text,
        textColor: palette.text, nodeTextColor: palette.text, titleColor: palette.text, lineColor: palette.line,
        defaultLinkColor: palette.line, edgeLabelBackground: palette.surface, clusterBkg: palette.alt,
        clusterBorder: palette.border, tertiaryColor: palette.alt, fontFamily: palette.font, fontSize: '15px',
      },
    });
    mermaid.initialize(makeConfig(false));
    const compound = await needsCompoundLayout(source, mermaid.mermaidAPI);
    if (compound) mermaid.initialize(makeConfig(true));
    const { svg } = await mermaid.render(renderPrefix + '-' + ++sequence, source);
    return compound ? svg.replace(/^<svg\b/, '<svg data-oml-compound=""') : svg;
  });
  tail = job.catch(() => {});
  return job;
}

export function mountSvg(container: HTMLElement, source: string): SVGSVGElement {
  const doc = container.ownerDocument;
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.localName !== 'svg') throw new Error('Mermaid did not return an SVG');
  // Keep local SVG marker references, but do not fetch remote assets as a side effect of opening a note.
  for (const node of root.querySelectorAll('image,script,foreignObject')) node.remove();
  for (const node of [root, ...root.querySelectorAll('*')]) {
    for (const attr of Array.from(node.attributes)) {
      if (/^on/i.test(attr.name) || (/^(?:xlink:)?href$/i.test(attr.name) && !attr.value.startsWith('#')))
        node.removeAttribute(attr.name);
      if (attr.name === 'style' && hasExternalCss(attr.value)) node.removeAttribute('style');
    }
  }
  for (const style of root.querySelectorAll('style')) {
    if (hasExternalCss(style.textContent ?? '')) style.remove();
  }
  for (const rect of root.querySelectorAll('.node rect.label-container')) {
    if (Number(rect.getAttribute('rx') ?? 0) === 0) {
      rect.setAttribute('rx', '8');
      rect.setAttribute('ry', '8');
    }
  }
  const svg = doc.importNode(root, true) as unknown as SVGSVGElement;
  const width = Number(svg.getAttribute('viewBox')?.trim().split(/[\s,]+/)[2]);
  if (Number.isFinite(width) && width > 0) {
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    svg.style.removeProperty('max-width');
    svg.style.setProperty('--oml-chart-width', Math.ceil(width) + 'px');
    svg.style.setProperty('--oml-readable-width', Math.ceil(width * 0.70) + 'px');
  }
  container.replaceChildren(svg);
  return svg;
}
function hasExternalCss(value: string): boolean {
  return /@import\b|url\(\s*['"]?\s*[^#\s'"]/i.test(value);
}
