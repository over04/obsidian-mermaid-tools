import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright-core';

const fixture = await readFile(new URL('./fixtures/computer-hardware.mmd', import.meta.url), 'utf8');
const script = await build({
  stdin: { contents: `
    export { isFlowchart, readPalette, renderGraph, mountSvg } from './src/render.ts';
    export { liveExtension, graphFences } from './src/live.ts';
    export { default as MermaidTools } from './src/main.ts';
    export { editorInfoField } from 'obsidian';
    export { EditorView, Decoration, WidgetType } from '@codemirror/view';
    export { EditorState } from '@codemirror/state';
  `, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'iife', globalName: 'LayoutTest', platform: 'browser', target: 'es2020',
  plugins: [{
    name: 'obsidian-test-host',
    setup(build) {
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'test-host' }));
      build.onLoad({ filter: /.*/, namespace: 'test-host' }, () => ({ resolveDir: process.cwd(), contents: `
        import { StateField } from '@codemirror/state';
        export const editorInfoField = StateField.define({ create: () => ({file:{path:'fixture.md'}}), update: value => value });
        export class MarkdownRenderChild { constructor(el) { this.containerEl = el; } }
        export class MarkdownView {}
        export class Plugin {
          app = { workspace: { on() {}, onLayoutReady() {} } };
          register() {}
          registerEvent() {}
          registerEditorExtension() {}
          registerMarkdownPostProcessor(processor) { this.postProcess = processor; }
        }
        export async function loadMermaid() { throw new Error('Unexpected native fallback'); }
      ` }));
    },
  }],
});
const engine = process.env.CHROMIUM ? chromium : webkit;
const browser = await engine.launch(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1536, height: 1000 } });
  await page.setContent(`<!doctype html><style>
  body { --background-primary:#f4f2eb; --background-secondary:#eeebe1; --background-modifier-border:#c6bdad;
    --text-normal:#26231e; --text-muted:#766e62; --font-text:Georgia, serif; background:var(--background-primary); }
  body.theme-dark { --background-primary:#201e21; --background-secondary:#362b34; --background-modifier-border:#715668;
    --text-normal:#ffe9e9; --text-muted:#c19b99; }
  </style><main id="light" class="oml-flowchart"></main><main id="dark" class="oml-flowchart"></main><section id="editor" class="markdown-source-view is-live-preview"></section>`);
  await page.addStyleTag({ content: await readFile(new URL('../styles.css', import.meta.url), 'utf8') });
  await page.addScriptTag({ content: script.outputFiles[0].text });
  const result = await page.evaluate(async (graph) => {
    const { renderGraph, mountSvg, readPalette, isFlowchart } = window.LayoutTest;
    const light = document.querySelector('#light');
    const dark = document.querySelector('#dark');
    const active = readPalette(light);
    document.body.classList.add('theme-dark');
    const alternate = readPalette(dark);
    document.body.classList.remove('theme-dark');
    const [svg, svg2] = await Promise.all([renderGraph(graph, active), renderGraph(graph, alternate)]);
    mountSvg(light, svg);
    mountSvg(dark, svg2);
    const summarize = (root) => ({
      sample: root.querySelector('.node')?.outerHTML.slice(0,900),
      labels: [...root.querySelectorAll('.node .label text')].map(node => node.textContent.trim()),
      paths: [...root.querySelectorAll('path.flowchart-link, path[data-edge="true"]')].map(path => path.getAttribute('d')),
      fill: getComputedStyle(root.querySelector('.node rect')).fill,
      stroke: getComputedStyle(root.querySelector('path.flowchart-link, path[data-edge="true"]')).stroke,
      corner: root.querySelector('.node rect').getAttribute('rx'),
      viewBox: root.firstElementChild.getAttribute('viewBox'),
      id: root.firstElementChild.id,
    });
    const offscreen = document.createElement('div');
    mountSvg(offscreen, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><style>@import "https://example.test/x";</style><image href="https://example.test/x"/><a href="https://example.test/"></a></svg>');
    return {
      light: summarize(light), dark: summarize(dark),
      classification: [
        isFlowchart(graph), isFlowchart('---\nconfig:\n  layout: dagre\n---\n%% sample\ngraph LR\n a-->b'),
        isFlowchart('%%{init: {"theme":"forest"}}%%\nflowchart LR\n a-->b'),
        isFlowchart('sequenceDiagram\n A->>B: Hello'),
      ],
      removedRemote: !offscreen.querySelector('image,style,a[href]'),
    };
  }, fixture);
  if (process.env.DEBUG_RENDER) console.log(JSON.stringify(result).slice(0,4400));
  assert.deepEqual(result.classification, [true, true, true, false]);
  assert.ok(result.removedRemote);
  assert.equal(result.light.labels.length, 31);
  assert.ok(result.light.labels.includes('计算机硬件'));
  assert.equal(result.light.paths.length, 38);
  assert.ok(result.light.paths.some(path => /Q/.test(path)), 'The route should contain rounded corners');
  assert.ok(result.light.paths.some(path => /L/.test(path)), 'The route should contain straight segments');
  assert.notEqual(result.light.id, result.dark.id);
  assert.equal(result.light.fill, 'rgb(238, 235, 225)');
  assert.equal(result.dark.fill, 'rgb(54, 43, 52)');
  assert.equal(result.light.stroke, 'rgb(118, 110, 98)');
  assert.equal(result.dark.stroke, 'rgb(193, 155, 153)');
  assert.equal(result.light.corner, '8');
  if (process.env.SCREENSHOTS) {
    await mkdir(process.env.SCREENSHOTS, { recursive: true });
    await page.locator('#light').screenshot({ path: process.env.SCREENSHOTS + '/layout-light.png' });
    await page.locator('#dark').screenshot({ path: process.env.SCREENSHOTS + '/layout-dark.png' });
  }
  const cm = await page.evaluate((fixture) => {
    const { EditorView, EditorState, Decoration, WidgetType, liveExtension, graphFences, editorInfoField } = window.LayoutTest;
    const fence = String.fromCharCode(96).repeat(3);
    const sequence = fence + 'mermaid\nsequenceDiagram\n A->>B: Hello\n' + fence;
    const graph = fence + 'mermaid\n' + fixture.trimEnd() + '\n' + fence;
    const doc = '# Demo\n\n' + sequence + '\n\n' + graph + '\n\n';
    const blocks = graphFences(doc);
    const refreshers = new Set();
    class FixtureWidget extends WidgetType {
      constructor(label) { super(); this.label = label; }
      toDOM() {
        const wrap = document.createElement('div');
        wrap.className = 'cm-preview-code-block cm-embed-block markdown-rendered cm-lang-mermaid';
        const native = document.createElement('div');
        native.textContent = this.label;
        native.className = 'mermaid';
        wrap.append(native);
        return wrap;
      }
    }
    const sequenceStart = doc.indexOf(sequence);
    const graphStart = doc.indexOf(graph);
    const decoration = EditorView.decorations.of(Decoration.set([
      Decoration.replace({ widget: new FixtureWidget('Native sequence'), block: true }).range(sequenceStart, sequenceStart + sequence.length),
      Decoration.replace({ widget: new FixtureWidget('Native flowchart'), block: true }).range(graphStart, graphStart + graph.length),
    ], true));
    const editor = new EditorView({
      state: EditorState.create({ doc, extensions: [decoration, editorInfoField, liveExtension(refreshers)] }),
      parent: document.querySelector('#editor'),
    });
    window.fixture = { editor, refreshers };
    const widgets = [...editor.contentDOM.querySelectorAll('.cm-lang-mermaid')];
    return { widgets: widgets.map(w => editor.posAtDOM(w)), flowchartFrom: blocks[0]?.from, sourceUnchanged: editor.state.doc.toString() === doc,
      nested: graphFences('> ' + fence + 'mermaid\n> graph LR\n>   A-->B\n> ' + fence).map(x => x.source) };
  }, fixture);
  assert.deepEqual(cm.nested, ['graph LR\n A-->B']);
  assert.ok(cm.sourceUnchanged);
  assert.equal(cm.widgets.length, 2);
  assert.equal(cm.widgets[1], cm.flowchartFrom);
  await page.locator('#editor .oml-live-ready > .oml-live-output svg').waitFor();
  const ui = await page.evaluate(() => {
    const widgets = [...document.querySelectorAll('#editor .cm-lang-mermaid')];
    return { sequence: getComputedStyle(widgets[0].querySelector('.mermaid')).display,
      enhanced: getComputedStyle(widgets[1].querySelector('.mermaid')).display,
      nodes: widgets[1].querySelectorAll('.oml-live-output .node').length };
  });
  assert.notEqual(ui.sequence, 'none');
  assert.equal(ui.enhanced, 'none');
  assert.equal(ui.nodes, 31);

  // Obsidian invokes the actual reading postprocessor before inserting its section into the pane.
  await page.evaluate(async (source) => {
    HTMLElement.prototype.onNodeInserted = function (fn, once) {
      const observer = new MutationObserver(() => {
        if (!this.isConnected) return;
        if (once) observer.disconnect();
        fn();
      });
      observer.observe(this.ownerDocument, { childList: true, subtree: true });
      return () => observer.disconnect();
    };
    const plugin = new window.LayoutTest.MermaidTools();
    plugin.onload();
    const mountSection = () => {
      const section = document.createElement('div');
      const pre = section.appendChild(document.createElement('pre'));
      const code = pre.appendChild(document.createElement('code'));
      code.className = 'language-mermaid';
      code.textContent = source;
      let child;
      plugin.postProcess(section, { addChild(diagram) { child = diagram; diagram.onload(); } });
      return { section, child };
    };
    const discarded = mountSection();
    discarded.child.onunload();
    const reading = mountSection();
    const pane = document.body.appendChild(document.createElement('section'));
    pane.className = 'markdown-preview-view markdown-rendered';
    pane.id = 'reading';
    // Drain the same renderer's queue so the old code has painted its detached fallback SVG.
    await window.LayoutTest.renderGraph('graph LR\nA-->B', window.LayoutTest.readPalette(pane));
    pane.append(reading.section, discarded.section);
  }, fixture.trimEnd());
  await page.locator('#reading .oml-flowchart > svg').waitFor();
  const parity = await page.evaluate(() => {
    const styleFor = (selector) => {
      const svg = document.querySelector(selector);
      return {
        font: getComputedStyle(svg.querySelector('.node .label text')).fontFamily,
        fill: getComputedStyle(svg.querySelector('.node rect')).fill,
        stroke: getComputedStyle(svg.querySelector('path.flowchart-link, path[data-edge="true"]')).stroke,
        viewBox: svg.getAttribute('viewBox'),
      };
    };
    const reading = styleFor('#reading .oml-flowchart > svg');
    const live = styleFor('#editor .oml-live-output > svg');
    const fitsNarrowPane = ['#reading', '#editor'].map(selector => {
      const pane = document.querySelector(selector);
      pane.style.width = '320px';
      const output = pane.querySelector('.oml-flowchart');
      const fits = output.scrollWidth <= output.clientWidth && pane.scrollWidth <= pane.clientWidth;
      pane.style.removeProperty('width');
      return fits;
    });
    return { reading, live, fitsNarrowPane,
      rendered: document.querySelectorAll('#reading .oml-flowchart > svg').length };
  });
  assert.deepEqual(parity.reading, parity.live, 'Reading view inherits the same theme as Live Preview');
  assert.deepEqual(parity.fitsNarrowPane, [true, true], 'Reading view and Live Preview fit their pane without horizontal scrolling');
  assert.match(parity.reading.font, /Georgia/);
  assert.equal(parity.rendered, 1, 'Unloaded sections cancel their insertion listener');

  await page.evaluate(() => {
    const { editor } = window.fixture;
    const answer = '计算机硬件';
    const from = editor.state.doc.toString().indexOf(answer);
    editor.dispatch({ changes: { from, to: from + answer.length, insert: '⟦cloze⟧' + answer + '⟦/cloze⟧' } });
  });
  const previewCloze = page.locator('#editor .oml-cloze-editing');
  await previewCloze.waitFor();
  assert.equal(await previewCloze.getAttribute('role'), null);
  assert.equal(await previewCloze.locator('.oml-cloze-line').evaluate(el=>getComputedStyle(el).visibility), 'visible');
  assert.equal(await page.locator('#editor .oml-cloze-concealed').count(), 0);
  assert.match(await page.locator('#editor .oml-live-output svg').textContent(), /计算机硬件/);
  assert.doesNotMatch(await page.locator('#editor .oml-live-output svg').textContent(), /⟦cloze⟧/);

  await page.evaluate(() => document.addEventListener('over04-cloze:query-v1', event => {
    if (event.detail.sourcePath === 'fixture.md') event.detail.state = { enabled:true, hidden:true };
  }));
  await page.locator('#editor .oml-live-output .node > rect.label-container').first().click({position:{x:7,y:7}});
  const fullscreenCloze = page.locator('dialog.oml-viewer [aria-pressed][role=button]');
  await fullscreenCloze.waitFor();
  assert.equal(await fullscreenCloze.getAttribute('aria-pressed'),'false');
  await fullscreenCloze.locator('.oml-cloze-mask').click();
  assert.equal(await fullscreenCloze.getAttribute('aria-pressed'),'true');
  assert.equal(await previewCloze.getAttribute('role'), null);
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    document.body.classList.add('theme-dark');
    for (const refresh of window.fixture.refreshers) refresh();
  });
  await page.waitForFunction(() => {
    const rect = document.querySelector('#editor .oml-live-output .node rect');
    return rect && getComputedStyle(rect).fill === 'rgb(54, 43, 52)';
  });
  await page.evaluate(() => window.fixture.editor.destroy());
  console.log('PASS: rounded orthogonal routing, native theme colors, Live Preview widget parity and SVG link filtering');
} finally {
  await browser.close();
}
