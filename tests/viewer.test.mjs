import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium, devices, webkit } from 'playwright-core';

const script = await build({ entryPoints: ['src/viewer.ts'], write: false, bundle: true, format: 'iife', globalName: 'ViewerTest' });
const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
const engine = process.env.CHROMIUM ? chromium : webkit;
const browser = await engine.launch(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {});
const fixture = (mode, wrap) => `<meta name="viewport" content="width=device-width,initial-scale=1"><body style="--background-primary:#182125;--text-normal:white">
  <div class="${mode}"><div class="${wrap}"><svg id="source" viewBox="0 0 800 400" width="440">
    <defs><marker id="arrow" markerWidth="10" markerHeight="10"><path d="M0 0 10 5 0 10z"/></marker></defs>
    <style>#source .themed { fill: rgb(54, 43, 52) }</style>
    <rect class="themed" x="0" y="0" width="800" height="400"/>
    <path id="edge" d="M60 60H760" marker-end="url(#arrow)"/>
    <a href="#destination"><rect x="50" y="220" width="160" height="100" fill="white"/></a>
  </svg></div><p>Note text</p></div><div id="destination"></div>
</body>`;
async function load(page, mode, host) {
  await page.setContent(fixture(mode, host));
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script.outputFiles[0].text });
  await page.evaluate(() => {
    window.cleanup = ViewerTest.enableViewer(document);
    window.linkClicks = 0;
    document.querySelector('a').addEventListener('click', event => {
      event.preventDefault();
      window.linkClicks++;
    });
  });
}
const dialog = page => page.locator('dialog.oml-viewer');
const readout = page => dialog(page).locator('output').textContent();
const transform = page => dialog(page).locator('.oml-viewer-diagram').evaluate(node => {
  const matrix = new DOMMatrix(getComputedStyle(node).transform);
  return { scale: matrix.a, x: matrix.e, y: matrix.f };
});
try {
  const desktop = await browser.newPage({ viewport: { width: 1024, height: 750 } });
  await load(desktop, 'markdown-preview-view', 'oml-render oml-flowchart');
  await desktop.locator('#source a rect').click();
  assert.equal(await dialog(desktop).count(), 0, 'Source diagram links must not open the viewer');
  await desktop.locator('#source .themed').click({ position: { x: 5, y: 5 } });
  await dialog(desktop).waitFor();
  assert.equal(await dialog(desktop).getAttribute('open'), '');
  assert.equal(await dialog(desktop).evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(24, 33, 37)');
  const cloned = dialog(desktop).locator('svg').first();
  assert.notEqual(await cloned.getAttribute('id'), 'source');
  const reference = await cloned.locator('path[marker-end]').getAttribute('marker-end');
  const markerId = await cloned.locator('marker').getAttribute('id');
  assert.equal(reference, `url(#${markerId})`);
  assert.equal(await cloned.locator('.themed').evaluate(el => getComputedStyle(el).fill), 'rgb(54, 43, 52)');
  const stage = dialog(desktop).locator('.oml-viewer-stage');
  assert.equal(await stage.evaluate(el => document.activeElement === el), true);
  await cloned.locator('a rect').click();
  assert.equal(await desktop.evaluate(() => window.linkClicks), 2, 'Viewer links retain note handlers');
  const before = await transform(desktop);
  await desktop.mouse.move(335, 245);
  await desktop.mouse.wheel(0, -100);
  await desktop.waitForFunction(scale => new DOMMatrix(getComputedStyle(document.querySelector('.oml-viewer-diagram')).transform).a > scale, before.scale);
  const zoomed = await transform(desktop);
  assert.ok(Math.abs((335 - zoomed.x) / zoomed.scale - (335 - before.x) / before.scale) < 1, 'Wheel zoom is anchored at the cursor');
  await desktop.mouse.move(400, 330);
  await desktop.mouse.down();
  await desktop.mouse.move(480, 370, { steps: 4 });
  await desktop.mouse.up();
  assert.ok((await transform(desktop)).x - zoomed.x >= 75);
  await dialog(desktop).getByRole('button', { name: 'Actual size' }).click();
  assert.equal(await readout(desktop), '100%');
  await dialog(desktop).getByRole('button', { name: 'Fit to screen' }).click();
  assert.equal(Math.round((await transform(desktop)).scale * 100), Math.round(before.scale * 100));
  await desktop.keyboard.press('Escape');
  await dialog(desktop).waitFor({ state: 'detached' });

  const mobile = await browser.newPage({ ...devices['iPhone 13'], deviceScaleFactor: 1, viewport: { width: 390, height: 640 } });
  await load(mobile, 'markdown-source-view is-live-preview', 'oml-live-output oml-flowchart');
  await mobile.locator('#source .themed').tap({ position: { x: 40, y: 40 } });
  await dialog(mobile).waitFor();
  const beforeTouch = await transform(mobile);
  if (process.env.VIEWER_SCREENSHOT) await mobile.screenshot({path: process.env.VIEWER_SCREENSHOT});
  assert.equal(await dialog(mobile).locator('.oml-viewer-stage').evaluate(el => getComputedStyle(el).touchAction), 'none');
  // Deliver two independent pointer IDs to the real WebKit DOM. Playwright cannot synthesize a native two-finger pinch in WebKit.
  const states = await mobile.evaluate(() => {
    const stage = document.querySelector('.oml-viewer-stage');
    const wrapper = document.querySelector('.oml-viewer-diagram');
    const originalDescendant = wrapper.querySelector('.themed');
    const send = (node, type, pointerId, clientX, clientY) => node.dispatchEvent(new PointerEvent(type,
      { bubbles: true, pointerType: 'touch', pointerId, clientX, clientY, button: 0 }));
    const snapshot = () => {
      const m = new DOMMatrix(getComputedStyle(wrapper).transform);
      return { scale: m.a, x: m.e, y: m.f };
    };
    send(originalDescendant, 'pointerdown', 2, 130, 210);
    send(originalDescendant, 'pointerdown', 3, 270, 210);
    send(originalDescendant, 'lostpointercapture', 2, 130, 210);
    send(stage, 'pointermove', 2, 95, 230);
    send(stage, 'pointermove', 3, 305, 230);
    const pinch = snapshot();
    send(stage, 'pointerup', 3, 305, 230);
    send(stage, 'pointermove', 2, 160, 260);
    const pan = snapshot();
    send(stage, 'pointercancel', 2, 160, 260);
    send(stage, 'pointermove', 2, 205, 260);
    return { pinch, pan, afterCancel: snapshot() };
  });
  assert.ok(Math.abs(states.pinch.scale / beforeTouch.scale - 1.5) < .01);
  assert.ok(Math.abs((200 - beforeTouch.x) / beforeTouch.scale - (200 - states.pinch.x) / states.pinch.scale) < 1);
  assert.ok(Math.abs((210 - beforeTouch.y) / beforeTouch.scale - (230 - states.pinch.y) / states.pinch.scale) < 1);
  assert.equal(Math.round(states.pan.x - states.pinch.x), 65);
  assert.equal(Math.round(states.pan.y - states.pinch.y), 30);
  assert.deepEqual(states.pan, states.afterCancel);
  await dialog(mobile).getByRole('button', { name: 'Close' }).tap();
  await dialog(mobile).waitFor({ state: 'detached' });
  await mobile.evaluate(() => window.cleanup());
  await mobile.locator('#source .themed').tap({ position: { x: 40, y: 40 } });
  assert.equal(await dialog(mobile).count(), 0, 'Unload detaches the document listener');
  console.log('Mermaid fullscreen: desktop mouse and mobile WebKit touch sequence passed.');
} finally {
  await browser.close();
}
