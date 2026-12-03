import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright-core';

const fixture = `flowchart TB
    subgraph U["用户态"]
        direction LR
        A["传递系统调用号及参数"] --> B["执行陷入指令"]
    end
    subgraph K["内核态"]
        direction RL
        C["保存现场"] --> D["查找并执行服务程序"]
        D --> E["恢复现场并执行异常返回指令"]
    end
    U -->|硬件切换至内核态| K
    K -->|硬件切换至用户态| F["继续执行用户程序"]`;
const fileSystem = await readFile(new URL('./fixtures/file-system.mmd', import.meta.url), 'utf8');
const script = await build({
  stdin:{contents:"export * from './src/render.ts'; export * from './src/cloze.ts'; export * from './src/viewer.ts';",resolveDir:process.cwd()}, write: false, bundle: true, format: 'iife', globalName: 'CompoundTest',
});
const engine = process.env.CHROMIUM ? chromium : webkit;
const browser = await engine.launch(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.setContent(`<!doctype html><style>body {
    --background-primary:#201e21; --background-secondary:#362b34; --background-secondary-alt:#28202e;
    --background-modifier-border:#715668; --text-normal:#ffe9e9; --text-muted:#c19b99;
  }</style><body class="theme-dark"><main class="markdown-preview-view"><div class="oml-flowchart"></div></main></body>`);
  await page.addStyleTag({content:await readFile(new URL('../styles.css',import.meta.url),'utf8')});
  await page.addScriptTag({ content: script.outputFiles[0].text });
  const results = await page.evaluate(async fixture => {
    const { mountSvg, readPalette, renderGraph, prepareCloze, enhanceCloze, DiagramCloze } = CompoundTest;
    const output = document.querySelector('.oml-flowchart');
    const palette = readPalette(output);
    const render = async source => mountSvg(output, await renderGraph(source, palette));
    const svg = await render(fixture);
    const node = id => svg.querySelector('g.node[id*="-flowchart-' + id + '-"]');
    const cluster = id => svg.querySelector('g.cluster[id$="-' + id + '"] rect');
    const edge = id => svg.querySelector('path[id$="-L_' + id + '_0"]');
    const box = el => { const { x, y, width, height } = el.getBoundingClientRect(); return { x, y, cx: x + width / 2, cy: y + height / 2, right: x + width, bottom: y + height }; };
    const nodes = Object.fromEntries([...('ABCDEF')].map(id => [id, { ...box(node(id)), rows: node(id).querySelectorAll('.label text tspan.row').length }]));
    const edges = ['U_K', 'K_F'].map(id => {
      const e = edge(id);
      return [0, .25, .5, .75, 1].map(ratio => {
        const point = e.getPointAtLength(e.getTotalLength() * ratio);
        const { x, y } = new DOMPoint(point.x, point.y).matrixTransform(e.getScreenCTM());
        return { x, y };
      });
    });
    const geom = {
      compound: svg.hasAttribute('data-oml-compound'),
      groups: [box(cluster('U')), box(cluster('K'))], nodes, edges,
      groupFill: getComputedStyle(cluster('U')).fill,
      nodeFill: getComputedStyle(node('A').querySelector('rect')).fill,
      edgeStroke: getComputedStyle(edge('U_K')).stroke,
      svg: box(svg),
      edgeText: [...svg.querySelectorAll('.edgeLabel text')].map(el => (el.textContent ?? '').trim()).filter(Boolean),
      remote: svg.querySelector('foreignObject, image, script'),
    };
    const ordinary = fixture.replace('U -->|硬件切换至内核态| K', 'B -->|硬件切换至内核态| C')
      .replace('K -->|硬件切换至用户态| F', 'E -->|硬件切换至用户态| F');
    const falsePositive = (await render(ordinary)).hasAttribute('data-oml-compound');
    const crossBoundary = (await render(fixture + '\n B -.-> C')).hasAttribute('data-oml-compound');
    const preservesElk = !(await render(fixture.replace('flowchart TB', 'flowchart-elk TB'))).hasAttribute('data-oml-compound');
    const directive = (await render('---\nconfig:\n  layout: elk\n---\n%% comment with ->\n' + fixture)).hasAttribute('data-oml-compound');
    output.style.width = '340px';
    const masked = prepareCloze(fixture.replace('保存现场', '⟦cloze⟧保存现场⟦/cloze⟧')
      .replace('硬件切换至内核态', '⟦cloze⟧硬件切换至内核态⟦/cloze⟧'), true);
    const narrow = await render(masked.source);
    document.addEventListener('over04-cloze:query-v1', e => { e.detail.state = {enabled:true,hidden:true}; });
    const dispose = enhanceCloze(narrow, masked.labels, new DiagramCloze(document,'compound.md'));
    const narrowWidth = narrow.getBoundingClientRect().width;
    const compoundCloze = narrow.querySelectorAll('.oml-cloze-button[aria-pressed=false]').length;
    dispose();
    return { ...geom, falsePositive, crossBoundary, preservesElk, directive, narrowWidth, compoundCloze };
  }, fixture);
  const { groups: [user, kernel], nodes, edges } = results;
  assert.ok(results.compound && results.directive && results.preservesElk);
  assert.ok(results.narrowWidth <= 341, 'A wide connected group fits a narrow reading pane');
  assert.equal(results.compoundCloze,2,'Cloze remains available on Dagre node and edge labels');
  assert.ok(!results.falsePositive, 'Edges to a group member are not group endpoints');
  assert.ok(!results.crossBoundary, 'A cross-boundary edge keeps even flat subgraphs in ELK');
  assert.ok(user.bottom < kernel.y && kernel.bottom < nodes.F.y, 'Groups and final node are stacked');
  assert.ok(Math.abs(user.cx - kernel.cx) < 0.8 && Math.abs(kernel.cx - nodes.F.cx) < 0.8, 'Groups and final node share a center axis');
  assert.ok(nodes.A.cx < nodes.B.cx && Math.abs(nodes.A.cy - nodes.B.cy) < 1, 'User subgroup is left-to-right');
  assert.ok(nodes.C.cx > nodes.D.cx && nodes.D.cx > nodes.E.cx && Math.abs(nodes.C.cy - nodes.E.cy) < 1, 'Kernel subgroup is right-to-left');
  assert.ok(Object.values(nodes).every(node => node.rows === 1 && node.right <= results.svg.right), 'Short labels stay on one line and inside the SVG');
  assert.ok(edges.every(line => line.every(point => Math.abs(point.x - user.cx) < 0.8)), 'Both transition paths are vertical and centered');
  assert.deepEqual(results.edgeText, ['硬件切换至内核态', '硬件切换至用户态']);
  assert.equal(results.groupFill, 'rgb(40, 32, 46)');
  assert.equal(results.nodeFill, 'rgb(54, 43, 52)');
  assert.equal(results.edgeStroke, 'rgb(193, 155, 153)');
  assert.equal(results.remote, null);

  const layout = await page.evaluate(async source => {
    const { mountSvg, readPalette, renderGraph, enableViewer } = CompoundTest;
    const output = document.querySelector('.oml-flowchart');
    const svg = mountSvg(output, await renderGraph(source, readPalette(output)));
    const { width: nativeWidth, height: nativeHeight } = svg.viewBox.baseVal;
    const sizes = [340, 720].map(width => {
      output.style.width = width + 'px';
      const bounds = svg.getBoundingClientRect();
      return { width: bounds.width, height: bounds.height, scrollWidth: output.scrollWidth, paneWidth: output.clientWidth };
    });
    enableViewer(document);
    const groups = ['S1', 'S2', 'S3', 'S4'];
    const node = id => svg.querySelector('g.node[id*="-flowchart-' + id + '-"]');
    const routes = groups.flatMap(id => ['SPACE_' + id, id + '_ALLOC']).map(id =>
      svg.querySelector('path[id$="-L_' + id + '_0"]').getAttribute('d'));
    return {
      compound: svg.hasAttribute('data-oml-compound'),
      nodeCount: svg.querySelectorAll('g.node').length,
      clusterCount: svg.querySelectorAll('g.cluster').length,
      edgeCount: svg.querySelectorAll('path[data-edge="true"]').length,
      branches: groups.map(id => svg.querySelector('g.cluster[id$="-' + id + '"] rect').getBoundingClientRect().toJSON()),
      space: node('SPACE').getBoundingClientRect().toJSON(),
      alloc: node('ALLOC').getBoundingClientRect().toJSON(),
      labelRows: ['SPACE', 'T1', 'B1', 'B3', 'B5'].map(id => node(id).querySelectorAll('.label text tspan.row').length),
      nativeWidth, nativeHeight, sizes,
      routes,
    };
  }, fileSystem);
  assert.ok(!layout.compound, 'Nested groups with boundary edges use ELK');
  assert.deepEqual([layout.nodeCount, layout.clusterCount, layout.edgeCount], [58, 7, 69]);
  assert.deepEqual(layout.labelRows, [1, 1, 1, 2, 4], 'Short labels and authored line breaks render intact');
  assert.ok(layout.nativeWidth > 720, 'The fixture is wider than either pane');
  for (const size of layout.sizes) {
    assert.equal(size.width, size.paneWidth, 'The chart fits the available pane width');
    assert.equal(size.scrollWidth, size.paneWidth, 'The chart creates no horizontal overflow');
    assert.ok(Math.abs(size.height - size.width * layout.nativeHeight / layout.nativeWidth) < 1,
      'Resizing the pane preserves the chart aspect ratio');
  }
  assert.ok(layout.branches.every((branch, i) =>
    (i === 0 || layout.branches[i - 1].right < branch.left)
    && layout.space.bottom < branch.top && branch.bottom < layout.alloc.top),
    'The four methods sit left-to-right between the fan-out and fan-in');
  const [table, list] = layout.branches;
  const center = box => box.left + box.width / 2;
  assert.ok(center(layout.space) > list.left && center(layout.space) < list.right,
    'Free-space management is above the free-list method');
  assert.ok(center(layout.alloc) > table.left && center(layout.alloc) < table.right,
    'Block allocation is below the free-table method');
  for (const path of layout.routes) {
    assert.match(path, /^M[\d.,+-]+(?:[LQ][\d.,+ -]+)+$/);
    let previous;
    for (const [, command, points] of path.matchAll(/([MLQ])([\d.,+ -]+)/g)) {
      const point = points.trim().split(/[, ]+/).slice(-2).map(Number);
      if (command === 'L') {
        assert.ok(point.some((value, i) => Math.abs(value - previous[i]) < 0.1), 'Straight segments are orthogonal');
      }
      previous = point;
    }
  }
  assert.ok(layout.routes.some(path => path.includes('Q')), 'Turns have rounded corners');
  await page.locator('main g.node[id*="-flowchart-USER-"]').click();
  const fullscreen = page.locator('dialog.oml-viewer');
  await fullscreen.getByRole('button', { name: 'Actual size' }).click();
  const fullSize = await fullscreen.locator('.oml-viewer-diagram').boundingBox();
  assert.ok(Math.abs(fullSize.width - layout.nativeWidth) < 1 && Math.abs(fullSize.height - layout.nativeHeight) < 1,
    'Fullscreen can restore the chart to its native dimensions');
  console.log('PASS: centered compound groups, LR/RL child directions, natural labels, SVG text and theme');
  console.log('PASS: nested file-system layout, responsive pane sizing and native fullscreen dimensions');
} finally {
  await browser.close();
}
