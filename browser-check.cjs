const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const url = pathToFileURL(require.resolve('./index.html')).href;

test('offline editing, guides, history, camera and canopy links', async t => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1400, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  const open = async query => {
    await page.goto(url + query);
    await page.waitForSelector('#viewport canvas');
    assert.equal(await page.isVisible('#viewport-error'), false);
    assert.deepEqual(errors, []);
  };
  const click = async selector => {
    await page.click(selector);
    await page.waitForSelector('[data-op="flip"]:enabled');
  };
  const status = () => page.textContent('#pass-count');
  await open('');
  assert.equal(await status(), 'Untangled');
  const dragRig = async (dx, dy) => {
    const badge = await page.locator('[data-badge="left"]').boundingBox();
    const x = badge.x + badge.width / 2;
    const y = badge.y + badge.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 10 });
    await page.mouse.up();
    await page.waitForSelector('[data-op="flip"]:enabled');
  };
  await dragRig(290, 0);
  assert.match(await page.textContent('#ops-list'), /Rig twist .*360°/);
  await dragRig(290, 0);
  assert.equal(await page.textContent('.op-badge'), '720°');
  await dragRig(-290, 0);
  await dragRig(-290, 0);
  assert.equal(await status(), 'Untangled');
  await page.mouse.move(170, 450);
  await page.mouse.down();
  await page.mouse.move(212, 450, { steps: 4 });
  await page.mouse.up();
  await dragRig(0, -290);
  assert.match(await page.locator('#ops-list .step').last().textContent(), /Rig flip .*360°/);
  await click('#reset');
  await click('[data-object="risers"]');
  for (const label of ['Flip forward 360°', 'Roll left 360°', 'Flip back 360°']) {
    await click('[aria-label="' + label + '"]');
  }
  assert.equal(await page.locator('#ops-list .cancelled').count(), 0);
  assert.match(await status(), /3 knots/);
  await click('#undo');
  await page.reload();
  await click('#redo');
  assert.match(await status(), /3 knots/);
  await click('#reset');
  await click('[data-object="risers"]');
  await click('#via-toggle');
  for (const [slot, id] of ['L-CD1', 'R-CD1', 'L-CD3', 'L-CD4', 'L-AB2', 'L-CD2'].entries()) {
    await page.selectOption('[data-slot="' + slot + '"]', id);
  }
  await click('#pass');
  await click('#guide-next');
  await click('[data-mode-button="move"]');
  await dragRig(55, -10);
  const offset = await page.evaluate(() => JSON.parse(localStorage.getItem('untangler.horizon150.v3')).offsets.rig);
  assert.ok(Math.hypot(...offset) > 0);
  assert.equal(await page.isVisible('#guide-step'), true);
  await click('#guide-next');
  assert.equal(await status(), 'Untangled');
  await click('#reset');
  await click('#fullscreen');
  await page.waitForSelector('[aria-label="Exit fullscreen"]');
  await click('[data-view="front"]');
  const badge = await page.locator('[data-badge="left"]').boundingBox();
  await page.mouse.click(badge.x + badge.width / 2, badge.y + badge.height / 2);
  assert.match(await page.textContent('#scene-hint'), /Click a gap/);
  const viewport = await page.locator('#viewport').boundingBox();
  const x = viewport.x + viewport.width / 2;
  const y = viewport.y + viewport.height * 0.64;
  await page.mouse.move(x, y);
  assert.equal(await page.isVisible('#pass-target'), true);
  await page.mouse.down();
  await page.mouse.move(x + 55, y, { steps: 5 });
  await page.mouse.up();
  assert.equal(await status(), 'Untangled');
  await click('[data-view="front"]');
  await page.mouse.move(x, y);
  assert.match(await page.textContent('#scene-hint'), /Entry L-AB1 \| R-AB1 → Exit L-CD1 \| R-CD1/);
  assert.equal(await status(), 'Untangled');
  await page.mouse.click(x, y);
  await page.waitForSelector('[data-op="flip"]:enabled');
  assert.match(await page.locator('#ops-list .step').last().textContent(), /Rig through L-AB1\|R-AB1 → L-CD1\|R-CD1/);
  assert.match(await status(), /1 knot/);
  await page.keyboard.press('Control+z');
  assert.equal(await status(), 'Untangled');
  await page.keyboard.press('Control+Shift+z');
  assert.match(await status(), /1 knot/);
  await page.keyboard.press('Control+z');
  await click('#fullscreen');
  await page.waitForSelector('[aria-label="Enter fullscreen"]');
  await click('#random');
  const link = new URL(await page.inputValue('#share-link'));
  assert.equal(link.searchParams.get('canopy'), 'horizon150');
  await page.keyboard.press('Escape');
  await page.selectOption('#canopy-select', 'comma110');
  await page.waitForFunction(() => document.title.startsWith('Davinci'));
  await open(link.search + '&seed=4');
  assert.equal(await page.inputValue('#canopy-select'), 'horizon150');
  await click('#guide-next');
  await click('#guide-next');
  assert.equal(await status(), 'Untangled');
  assert.equal(await page.locator('#ops-list .group .step.cancelled').count(), 2);
  await open('?random=1&level=3&seed=39&canopy=horizon150');
  await click('#guide-next');
  const bundles = await page.textContent('#guide-bundles');
  await page.locator('#row-spacing').press('End');
  assert.equal(await page.inputValue('#row-spacing'), '160');
  assert.equal(await page.textContent('#guide-bundles'), bundles);
  await click('#guide-next');
  assert.equal(await status(), 'Untangled');
  for (const id of ['comma110', 'beamer3', 'blackoutPlus18']) {
    await open('?canopy=' + id);
    assert.equal(await page.isVisible('#row-spacing'), false);
    assert.ok((await page.getAttribute('#manual-link', 'href')).startsWith('docs/'));
    await click('[aria-label="Twist clockwise 180°"]');
    await click('[aria-label="Twist counterclockwise 180°"]');
    assert.equal(await status(), 'Untangled');
  }
  await page.evaluate(() => localStorage.setItem('untangler.blackoutPlus18.v3', '{'));
  await page.reload();
  assert.match(await page.textContent('#storage-warning'), /Could not load/);
  await click('[aria-label="Twist clockwise 180°"]');
  assert.equal(await page.isVisible('#storage-warning'), false);
  assert.equal(await page.evaluate(() => {
    const buffers = createLineBuffers(THREE);
    const path = Array.from({ length: 12 }, (_, i) => new THREE.Vector3(0, i, 0));
    const line = new THREE.Line();
    const highlight = new THREE.Mesh();
    buffers.line(line, path, []);
    buffers.tube(highlight, path, 0.02);
    const original = line.geometry;
    const tube = highlight.geometry;
    path.length = 4;
    path[0].x = 1;
    buffers.line(line, path, []);
    buffers.tube(highlight, path, 0.02);
    return original === line.geometry && tube === highlight.geometry &&
      original.drawRange.count === 4 && original.attributes.position.getX(0) === 1 &&
      tube.drawRange.count === 108 && tube.attributes.position.array.every(Number.isFinite);
  }), true);
  assert.deepEqual(errors, []);
});
