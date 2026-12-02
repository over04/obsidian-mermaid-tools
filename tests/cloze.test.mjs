import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium, devices, webkit } from 'playwright-core';

const script = await build({
  stdin: { contents: "export * from './src/viewer.ts'; export * from './src/render.ts'; export * from './src/cloze.ts';", resolveDir: process.cwd() },
  bundle: true, write: false, format: 'iife', globalName: 'LayoutTest',
});
const engine = process.env.CHROMIUM ? chromium : webkit;
const browser = await engine.launch(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {});
try {
  const page = await browser.newPage({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><main class="markdown-preview-view"><div class="oml-flowchart"></div></main>');
  await page.addStyleTag({ content: await readFile(new URL('../styles.css', import.meta.url), 'utf8') });
  await page.addScriptTag({ content: script.outputFiles[0].text });
  const measurements = await page.evaluate(async () => {
    const { prepareCloze, renderGraph, mountSvg, readPalette, DiagramCloze, enhanceCloze, enableViewer } = LayoutTest;
    window.shared = { enabled: false, hidden: true };
    const answer = '中央处理器';
    const graph = 'flowchart TB\n A["前缀 ⟦cloze:' + encodeURIComponent('硬件') + '⟧' + answer + '⟦/cloze⟧ 后缀<br/>再 ⟦cloze⟧' + answer + '⟦/cloze⟧"]\n A -->|"⟦cloze⟧存储总线⟦/cloze⟧"| B["另一行：⟦cloze⟧第一部分<br/>第二部分⟦/cloze⟧"]';
    document.addEventListener('over04-cloze:query-v1', event => {
      assertPath(event.detail.sourcePath);
      event.detail.state = { ...window.shared };
    });
    function assertPath(path) { if (path !== 'test.md') throw new Error('Incorrect sourcePath'); }
    const wrap = document.querySelector('.oml-flowchart');
    const prepared = prepareCloze(graph, true);
    const plainSvg = mountSvg(wrap, await renderGraph(prepareCloze(graph).source, readPalette(wrap)));
    const plain = plainSvg.getAttribute('viewBox');
    const labels = () => [...wrap.querySelectorAll('.node .label text:not(.oml-cloze-hint), .edgeLabel text:not(.oml-cloze-hint)')].map(el => ({ value: el.textContent, extents: [el.getBBox().x, el.getBBox().y, el.getBBox().width, el.getBBox().height] }));
    const plainLabels = labels();
    const svg = mountSvg(wrap, await renderGraph(prepared.source, readPalette(wrap)));
    enhanceCloze(svg, prepared.labels, new DiagramCloze(document, 'test.md'));
    enableViewer(document);
    window.change = (sourcePath = null, reason = 'toggle') => document.dispatchEvent(new CustomEvent('over04-cloze:change-v1', { detail: { sourcePath, reason } }));
    return { plain, plainLabels, cloze: svg.getAttribute('viewBox'), labels: labels(), parts: wrap.querySelectorAll('.oml-cloze-button').length };
  });
  if (process.env.DEBUG_RENDER) console.log(JSON.stringify(measurements, null, 2));
  assert.equal(measurements.cloze, measurements.plain, 'Cloze markers must not change the diagram layout');
  assert.deepEqual(measurements.labels, measurements.plainLabels, 'Cloze wrappers must not change SVG text or its geometry');
  assert.ok(measurements.parts >= 5, 'Single and multiline node answers, plus one edge label');
  const inline = page.locator('main .oml-cloze-button[role="button"]');
  const full = page.locator('dialog .oml-cloze-button[role="button"]');
  const dialog = page.locator('dialog.oml-viewer');
  assert.equal(await inline.count(), 0);
  await page.evaluate(() => { window.shared.enabled = true; window.change('test.md', 'availability'); });
  assert.equal(await inline.count(), measurements.parts);
  assert.equal(await inline.and(page.locator('[tabindex="0"]')).count(), 4, 'Each authored cloze has one keyboard stop');
  assert.equal(await inline.filter({ hasText: '硬件' }).count(), 1);
  assert.equal(await inline.nth(0).getAttribute('aria-pressed'), 'false');
  const edge = page.locator('main .edgeLabel .oml-cloze-button');
  const edgePaint = () => edge.locator('.oml-cloze-mask').evaluate(rect => {
    const style = getComputedStyle(rect);
    return { fill: style.fill, opacity: style.opacity, visible: style.visibility };
  });
  const hiddenPaint = await edgePaint();
  await inline.nth(0).tap();
  const revealedPaint = await edgePaint();
  if (process.env.DEBUG_RENDER) console.log({ hiddenPaint, revealedPaint });
  assert.equal(hiddenPaint.fill, 'rgb(136, 136, 136)');
  assert.equal(hiddenPaint.opacity, '1');
  assert.equal(revealedPaint.fill, 'rgba(0, 0, 0, 0)');
  assert.equal(revealedPaint.visible, 'visible', 'The answer can still be tapped after reveal');
  assert.equal(await inline.nth(0).getAttribute('aria-pressed'), 'true');
  assert.equal(await inline.nth(2).getAttribute('aria-pressed'), 'false');
  assert.equal(await dialog.count(), 0, 'A cloze tap must never open fullscreen');
  await page.locator('main .node rect.label-container').first().tap({ position: { x: 4, y: 4 } });
  await dialog.waitFor();
  assert.equal(await full.nth(0).getAttribute('aria-pressed'), 'true');
  await full.nth(0).tap();
  assert.equal(await inline.nth(0).getAttribute('aria-pressed'), 'false');
  assert.equal(await full.nth(0).getAttribute('aria-pressed'), 'false');
  const drag = await full.nth(0).boundingBox();
  await page.mouse.move(drag.x + drag.width / 2, drag.y + drag.height / 2);
  await page.mouse.down();
  await page.mouse.move(drag.x + drag.width / 2 + 35, drag.y + drag.height / 2);
  await page.mouse.up();
  assert.equal(await full.nth(0).getAttribute('aria-pressed'), 'false', 'Dragging from a cloze never toggles it');
  const next = page.locator('dialog .node .oml-cloze-button[tabindex="0"]').nth(1);
  await next.focus();
  await page.keyboard.press('Enter');
  assert.equal(await next.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('main .node .oml-cloze-button[tabindex="0"]').nth(1).getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => { window.shared.hidden = false; window.change('elsewhere.md'); });
  assert.equal(await full.nth(0).getAttribute('aria-pressed'), 'false');
  await page.evaluate(() => window.change());
  assert.equal(await full.nth(0).getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => { window.shared.enabled = false; window.change('test.md', 'settings'); });
  assert.equal(await full.count(), 0);
  assert.equal(await inline.count(), 0);
  assert.equal(await page.locator('.oml-cloze-concealed').count(), 0);
  console.log('PASS: Mermaid node and edge cloze layout, hints, mobile taps, fullscreen sync, drag, keyboard and bridge state');
} finally {
  await browser.close();
}
