const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { mkdir, readFile } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const { cpus, platform, release: osRelease } = require('node:os');
const { chromium, firefox } = require('@playwright/test');

const gpuTest = process.argv.includes('--gpu');
const volumeTest = process.argv.includes('--volume');
const volumeTouch = process.argv.includes('--volume-touch');
const volumeParity = process.argv.includes('--volume-parity');
const scenarioPreview = process.argv.includes('--scenario-preview');
const cumulusPreview = process.argv.includes('--cumulus-preview');
const root = resolve(__dirname, '../build/site');
const prefix = '/cloud-formation-test/';
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.wasm': 'application/wasm', '.wgsl': 'text/plain', '.json': 'application/json' };
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const file = resolve(root, path === prefix ? 'index.html' : path.slice(prefix.length));
  if (path.startsWith(prefix) && file.startsWith(root + sep)) {
    try {
      const data = await readFile(file);
      response.writeHead(200, { 'Content-Type': mime[extname(file)] });
      response.end(data);
      return;
    } catch {}
  }
  response.writeHead(404).end();
});

async function open(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => !document.querySelector('#pause').disabled ||
    document.querySelector('#status').textContent, undefined, { timeout: 5000 });
  assert.equal(await page.locator('#pause').isEnabled(), true, await page.locator('#status').textContent());
  await page.locator('#pause').click();
}

async function selectScenario(page, scenario) {
  await page.locator('#scenario').selectOption(scenario);
  await page.locator('#load-scenario').click();
}

async function point(page, x, y) {
  const viewport = page.locator('#viewport');
  await viewport.scrollIntoViewIfNeeded();
  const box = await viewport.boundingBox();
  return { x: Math.round(box.x + box.width * x), y: Math.round(box.y + box.height * y) };
}

async function pinSource(page, kind, x, y) {
  await page.locator('#brush-tool').selectOption(String(kind));
  await page.locator('#pin-tool').click();
  const position = await point(page, x, y);
  await page.mouse.click(position.x, position.y);
}

async function sweep(page, touch, edge = false) {
  const a = await point(page, edge ? .02 : .16, edge ? .16 : .52);
  const b = await point(page, edge ? .02 : .82, edge ? .82 : .52);
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [b] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await cdp.detach();
    }
  } else {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y);
    await page.mouse.up();
  }
}

async function checkBrush(page, touch, shared = false) {
  await selectScenario(page, 'cumulus');
  if (shared) await page.locator('#section').click();
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), 0);
  await sweep(page, touch, shared);
  assert.ok(await page.evaluate(() => cloudFormationTest.settings().pendingStrokes) >= 12);
  assert.ok(await page.locator('#brush-overlay .queued').count() >= 12);
  const effect = async () => page.evaluate(async edge => {
    const { dimensions: [width, height, depth], fields } = await cloudFormationTest.snapshot({ full: true });
    const z = Math.floor(depth / 2);
    const row = Math.floor(height * .52);
    return Array.from({ length: 9 }, (_, i) => {
      const along = .20 + i * .07;
      return fields[((z * height + (edge ? Math.floor(height * along) : row)) * width +
        (edge ? 0 : Math.floor(width * along))) * 8];
    });
  }, shared);
  const before = await effect();
  await page.locator('#step').click();
  await page.waitForFunction(() => cloudFormationTest.settings().tick === 1);
  const after = await effect();
  assert.ok(after.every((value, index) => value > before[index] + .025), 'Brush stamps connect between touch samples');
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().pendingStrokes), 0);
  await pinSource(page, 2, shared ? .40 : .55, .62);
  const pin = await page.evaluate(() => cloudFormationTest.settings().pins[0]);
  await page.locator('#move-source').click();
  const next = await point(page, .63, .73);
  await page.mouse.click(next.x, next.y);
  assert.ok(await page.evaluate(x => cloudFormationTest.settings().pins[0].x > x, pin.x));
  if (shared) {
    await page.locator('#satellite').click();
    const slice = page.locator('#brush-slice');
    await slice.fill('27');
    assert.equal(await page.locator('#brush-overlay .selected').count(), 1);
    assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), 1);
  }
  await page.locator('#delete-source').click();
  assert.deepEqual(await page.evaluate(() => cloudFormationTest.settings().pins), []);
  await pinSource(page, 0, .52, .5);
  await pinSource(page, 1, .34, .48);
  assert.ok(await page.evaluate(() => cloudFormationTest.settings().pins.some(pin => pin.kind === 1)));
  await page.locator('#restart').click();
  assert.deepEqual(await page.evaluate(() => cloudFormationTest.settings().pins), []);
}

async function previewScenarios(page) {
  await page.locator('#orbit').click();
  await page.locator('#pause').click();
  for (const scenario of ['cumulus', 'stratus', 'stratocumulus', 'storm', 'cirrus']) {
    await selectScenario(page, scenario);
    await page.waitForFunction(() => cloudFormationTest.settings().tick >= 600);
    await page.locator('#viewport').screenshot({ path: 'artifacts/weather-' + scenario + '.png' });
  }
}

async function checkVolumeResolution(page) {
  await page.locator('#orbit').click();
  for (const [width, height] of [[32, 16], [128, 64], [256, 64], [64, 32]]) {
    await page.locator('#size').selectOption(String(width));
    assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), 0);
    assert.equal(await page.locator('#dimensions').textContent(), `${width} × ${width} × ${height}`);
    await page.locator('#step').click();
    await page.waitForFunction(() => cloudFormationTest.settings().tick === 1);
    assert.deepEqual(await page.evaluate(async () => {
      const { dimensions, fields } = await cloudFormationTest.snapshot({ full: true });
      const [columns, levels] = dimensions;
      const ground = fields.subarray((levels - 1) * columns * 8, levels * columns * 8);
      return { dimensions, length: fields.length, valid: fields.every(Number.isFinite),
        heated: ground.some((value, index) => index % 8 === 4 && value > 0) };
    }), { dimensions: [width, height, width], length: width * height * width * 8, valid: true, heated: true });
  }
}

async function previewCumulus(page) {
  await page.locator('#pause').click();
  for (const seed of [1, 7, 42]) {
    await page.locator('#seed').fill(String(seed));
    await page.locator('#seed').press('Tab');
    await selectScenario(page, 'cumulus');
    for (const tick of [360, 600]) {
      await page.waitForFunction(target => cloudFormationTest.settings().tick >= target, tick);
      await page.locator('#viewport').screenshot({ path: `artifacts/cumulus-${seed}-${tick}.png` });
    }
  }
}

async function volume(page) {
  await page.locator('#world-mode').selectOption('edges');
  await page.locator('#satellite').click();
  await selectScenario(page, 'storm');
  for (const [kind, x, y] of [[0, .40, .65], [0, .55, .59], [2, .45, .67], [2, .57, .63]]) {
    await pinSource(page, kind, x, y);
  }
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().pins.length), 4);
  await page.locator('#section').click();
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().pins.length), 4);
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), 0);
  await page.locator('#satellite').click();
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().pins.length), 4);
  await page.locator('#pause').click();
  await page.waitForFunction(() => cloudFormationTest.settings().tick > 12);
  await page.evaluate(() => cloudFormationTest.startBenchmark());
  await page.waitForTimeout(60_000);
  const report = await page.evaluate(() => cloudFormationTest.stopBenchmark());
  console.log(JSON.stringify({ cpu: cpus()[0]?.model, os: `${platform()} ${osRelease()}`,
    backend: gpuTest ? 'gpu' : 'cpu', browser: await page.evaluate(() => navigator.userAgent), ...report }));
}

async function checkWrapped(page, parity) {
  assert.equal(await page.locator('#world-mode').inputValue(), 'wrapped');
  await page.locator('#section').click();
  await page.locator('#brush-slice').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#brush-tool').isVisible(), false);
  assert.equal(await page.locator('#windSpeed').count(), 0);
  assert.ok(await page.locator('#moisture').isVisible());
  assert.equal(await page.locator('#moisture').getAttribute('aria-label'), 'Ground evaporation');
  await selectScenario(page, 'cumulus');
  const base = page.getByRole('slider', { name: 'Minimum cloud altitude' });
  const originalHeight = await base.inputValue();
  await base.fill('0.4');
  assert.equal(await base.getAttribute('aria-valuetext'), '40%');
  const rain = page.getByRole('slider', { name: 'Precipitation efficiency' });
  const originalRain = await rain.inputValue();
  await rain.fill('1');
  assert.equal(await base.inputValue(), '0.4');
  await selectScenario(page, 'stratocumulus');
  assert.equal(await base.inputValue(), '0.4');
  assert.equal(await rain.inputValue(), '1');
  const humidity = page.getByRole('slider', { name: 'Boundary-layer relative humidity' });
  assert.ok(Number(await humidity.inputValue()) > .6);
  const before = await page.evaluate(async () => (await cloudFormationTest.snapshot({ full: true })).fields[64 * 31 * 8]);
  await humidity.fill('0.4');
  await page.locator('#restart').click();
  const after = await page.evaluate(async () => (await cloudFormationTest.snapshot({ full: true })).fields[64 * 31 * 8]);
  assert.ok(after < before, 'Manual humidity settings change the same initialized atmosphere as the preset');
  await base.fill(originalHeight);
  await rain.fill(originalRain);
  await selectScenario(page, 'cumulus');
  await page.locator('#step').click();
  await page.waitForFunction(() => cloudFormationTest.settings().tick === 1);
  const phase = await page.evaluate(() => cloudFormationTest.settings().forcingPhase);
  await page.getByRole('slider', { name: 'Day–night cycle duration' }).fill('20');
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().forcingPhase), phase);
  await page.locator('#step').click();
  await page.waitForFunction(() => cloudFormationTest.settings().tick === 2);
  assert.ok(Math.abs(await page.evaluate(() => cloudFormationTest.settings().forcingPhase) - phase - 1 / 1200) < 1e-9,
    'Changing cycle duration changes its rate without jumping to a new phase');
  await selectScenario(page, 'cumulus');
  await page.locator('#step').click();
  await page.waitForFunction(() => cloudFormationTest.settings().tick === 1);
  assert.ok(await page.evaluate(async () => {
    const { dimensions: [w, h, d], fields } = await cloudFormationTest.snapshot({ full: true });
    for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const cell = ((z * h + y) * w + x) * 8;
      if (fields[cell + 4] > 0 && y === h - 1) return true;
    }
    return false;
  }));
  if (parity) {
    for (const mode of ['cpu', 'gpu']) {
      await page.locator('#backend').selectOption(mode);
      await page.waitForFunction(name => cloudFormationTest.settings().activeBackend === name, mode);
      await page.locator('#restart').click();
      await page.evaluate(() => {
        const step = document.querySelector('#step');
        for (let tick = 0; tick < 120; tick++) step.click();
      });
      await page.waitForFunction(() => cloudFormationTest.settings().tick === 120);
      const maxError = await page.evaluate(async currentMode => {
        const { dimensions: [w, h, d], fields } = await cloudFormationTest.snapshot({ full: true });
        for (let z = 0; z < d; z++) for (let y = h - 4; y < h; y++) for (let x = 0; x < w; x++) {
          const i = ((z * h + y) * w + x) * 8;
          if (fields[i + 1] > 0 || fields[i + 2] > 0) return Infinity;
        }
        if (currentMode === 'cpu') { window.wrappedCpu = fields; return 0; }
        let error = 0;
        for (let i = 0; i < fields.length; i++) error = Math.max(error, Math.abs(fields[i] - window.wrappedCpu[i]));
        delete window.wrappedCpu;
        return error;
      }, mode);
      assert.ok(Number.isFinite(maxError), `Wrapped Cumulus should keep the surface clear on ${mode}`);
      assert.ok(maxError < .001, `Wrapped CPU/GPU parity at tick 120, got ${maxError}`);
    }
    await page.locator('#backend').selectOption('cpu');
  }
  await page.locator('#world-mode').selectOption('edges');
  assert.ok(await page.locator('#brush-tool').isVisible());
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), 0);
  const wind = page.getByRole('slider', { name: 'Wind from' });
  await wind.fill('360');
  assert.equal(await wind.getAttribute('aria-valuetext'), '360° N');
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().parameters.windDirection), 90);
  await wind.fill('270');
  assert.equal(await wind.getAttribute('aria-valuetext'), '270° W');
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().parameters.windDirection), 0);
}

async function rotateVolume(page) {
  assert.equal(await page.locator('#orbit').getAttribute('aria-pressed'), 'true');
  const canvas = page.locator('#cpu');
  const before = await canvas.screenshot();
  const tick = await page.evaluate(() => cloudFormationTest.settings().tick);
  await sweep(page, true);
  const after = await canvas.screenshot({ path: 'artifacts/orbit-mobile.png' });
  assert.notDeepEqual(after, before, 'A finger drag rotates the rendered view');
  assert.deepEqual(await page.evaluate(() => {
    const { tick, pendingStrokes, pins } = cloudFormationTest.settings();
    return [tick, pendingStrokes, pins.length];
  }), [tick, 0, 0], 'Orbiting leaves the paused simulation untouched');
  await page.locator('#reset-camera').click();
  assert.deepEqual(await canvas.screenshot(), before);
}

async function cpu(page) {
  const snapshot = () => page.evaluate(async () => (await cloudFormationTest.snapshot()).tick);
  const first = await snapshot();
  await page.locator('#step').click();
  await page.waitForFunction(tick => cloudFormationTest.settings().tick === tick, first + 1);
  await page.locator('#section').click();
  assert.equal(await snapshot(), 0);
  await page.locator('#satellite').click();
  assert.equal(await snapshot(), first + 1);
  await page.locator('#restart').click();
  assert.equal(await snapshot(), 0);
  await page.evaluate(() => {
    window.initial = cloudFormationTest.snapshot();
    document.querySelector('#step').click();
  });
  await page.waitForFunction(() => cloudFormationTest.settings().tick === 1);
  await page.locator('#restart').click();
  assert.equal(await page.evaluate(async () => {
    const [a, b] = await Promise.all([window.initial, cloudFormationTest.snapshot()]);
    return a.state.every((value, index) => value === b.state[index]);
  }), true);

  for (const size of [256, 1024, 512]) {
    await page.locator('#size').selectOption(String(size));
    assert.deepEqual(await page.evaluate(async () => {
      const { tick, state } = await cloudFormationTest.snapshot();
      return [tick, state.length];
    }), [0, size ** 2 * 2]);
  }
  const seed = page.locator('#seed');
  await seed.fill('2');
  await seed.press('Tab');
  assert.deepEqual(await page.evaluate(async () => {
    const current = await cloudFormationTest.snapshot();
    const initial = await window.initial;
    return [current.seed, current.tick, current.state.some((value, index) => value !== initial.state[index])];
  }), [2, 0, true]);
  await page.locator('#section').click();
  assert.equal(await snapshot(), 0);
  await page.locator('#satellite').click();
  await seed.fill('1');
  await seed.press('Tab');

  await page.evaluate(() => cloudFormationTest.setParameter('moisture', .02));
  await page.getByRole('button', { name: 'Preset 2', exact: true }).click();
  await page.evaluate(() => cloudFormationTest.setParameter('moisture', .015));
  await page.locator('#section').click();
  await page.evaluate(() => cloudFormationTest.setParameter('lift', 2.25));
  await page.locator('#field').selectOption('vapour');
  await page.reload();
  await page.locator('#pause:enabled').waitFor();
  assert.equal(await page.locator('#lift').inputValue(), '2.25');
  assert.equal(await page.locator('#field').inputValue(), 'vapour');
  await page.locator('#satellite').click();
  assert.equal(await page.locator('#moisture').inputValue(), '0.015');
  await page.locator('#reset').click();
  assert.equal(await page.locator('#moisture').inputValue(), '0.0065');
  await page.getByRole('button', { name: 'Preset 1', exact: true }).click();
  assert.equal(await page.locator('#moisture').inputValue(), '0.02');
  await page.locator('#field').selectOption('cloud');
  await page.locator('#reset').click();
  await page.waitForFunction(() => cloudFormationTest.settings().tick > 30);
  assert.ok(await page.locator('#cpu').evaluate(canvas => {
    const pixels = new Uint8Array(4);
    const gl = canvas.getContext('webgl2');
    // Read on the next animation frame before the browser clears the drawing buffer.
    return new Promise(resolve => requestAnimationFrame(() => {
      gl.readPixels(canvas.width / 2, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      resolve(pixels[2] > 10);
    }));
  }), 'WebGL renders visible pixels');
  await page.screenshot({ path: 'artifacts/satellite.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#section').click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const settings = await page.getByRole('complementary').boundingBox();
  const viewport = await page.locator('#viewport').boundingBox();
  assert.ok(settings.y > viewport.y + viewport.height, 'Narrow layout keeps controls below the viewport');
  await page.waitForFunction(() => cloudFormationTest.settings().tick > 30);
  await page.screenshot({ path: 'artifacts/cross-section-mobile.png', fullPage: true });
}

async function gpu(page, shared = false) {
  if (!shared) await page.locator('#size').selectOption('256');
  for (const view of shared ? ['section'] : ['satellite', 'section']) {
    await page.locator('#' + view).click();
    if (view === 'section') await selectScenario(page, 'storm');
    if (shared) await page.evaluate(() => {
      cloudFormationTest.setParameter('inletVariation', .35);
      cloudFormationTest.setParameter('inletRipple', .04);
      cloudFormationTest.setParameter('inversionStrength', .19);
    });
    await page.evaluate(() => { window.cpuFixtures = []; });
    for (const backend of ['cpu', 'gpu']) {
      await page.locator('#backend').selectOption(backend);
      await page.waitForFunction(mode => cloudFormationTest.settings().activeBackend === mode ||
        document.querySelector('#status').textContent.includes('Using CPU'), backend);
      assert.equal(await page.evaluate(() => cloudFormationTest.settings().activeBackend), backend,
        await page.locator('#status').textContent());
      await page.locator('#restart').click();
      for (const [tick, tolerance] of [[0, 0], [1, 1e-4], [60, 1e-3]]) {
        if (tick === 1) {
          await pinSource(page, 0, .51, .49);
          if (view === 'section') await pinSource(page, 2, .47, .65);
          if (shared) {
            await pinSource(page, 3, .1, .59);
            await pinSource(page, 4, .88, .40);
          }
          await page.locator('#brush-tool').selectOption('1');
          await sweep(page, false, shared);
        }
        await page.evaluate(target => {
          for (let index = 0; index < target; index++) document.querySelector('#step').click();
        }, tick === 0 ? 0 : tick === 1 ? 1 : 59);
        await page.waitForFunction(target => cloudFormationTest.settings().tick === target, tick);
        const difference = await page.evaluate(async ({ tick, backend, view, shared }) => {
          const { fields: state } = await cloudFormationTest.snapshot({ full: true });
          if (backend === 'cpu') {
            window.cpuFixtures[tick] = state;
            return 0;
          }
          let max = 0;
          let cell = 0;
          let changed = 0;
          for (let index = 0; index < state.length; index++) {
            const lower = shared && index % 8 === 4 ? -1 : 0;
            if (!Number.isFinite(state[index]) || state[index] < lower || state[index] > 1) {
              return { invalid: index, value: state[index] };
            }
            const error = Math.abs(state[index] - window.cpuFixtures[tick][index]);
            if (state[index] !== window.cpuFixtures[0][index]) changed++;
            if (error > max) {
              max = error;
              cell = index;
            }
          }
          if (shared && tick === 60 && !state.some((value, index) => index % 8 === 6 && Math.abs(value - .5) > .04)) {
            return { missing: 'flow' };
          }
          if (!shared && view === 'section' && tick === 60) {
            for (const [field, name] of [[2, 'ice'], [3, 'rain']]) {
              if (!state.some((value, index) => index % 8 === field && value > .02)) return { missing: name };
            }
          }
          return { max, cell, changed, gpu: [...state.slice(cell - 1, cell + 1)],
            cpu: [...window.cpuFixtures[tick].slice(cell - 1, cell + 1)],
            initial: [...window.cpuFixtures[0].slice(cell - 1, cell + 1)] };
        }, { tick, backend, view, shared });
        if (backend === 'gpu') assert.ok(difference.max <= tolerance, `${view} tick ${tick}: ${JSON.stringify(difference)}`);
      }
    }
    await page.locator('#backend').selectOption('cpu');
    assert.equal(await page.evaluate(async () => (await cloudFormationTest.snapshot()).tick), 60);
    await page.locator('#backend').selectOption('gpu');
    assert.equal(await page.evaluate(async () => (await cloudFormationTest.snapshot()).tick), 60);
    await page.locator('#backend').selectOption('cpu');
  }
  await page.locator('#backend').selectOption('gpu');
  await page.locator('#satellite').click();
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), 60);
  await page.locator('#section').click();
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), 60);
  if (shared) await checkVolumeResolution(page);
  for (const size of shared ? [] : [512, 1024]) {
    await page.locator('#size').selectOption(String(size));
    await page.locator('#step').click();
    await page.waitForFunction(() => cloudFormationTest.settings().tick === 1);
    assert.equal(await page.evaluate(async () => (await cloudFormationTest.snapshot()).size), size);
  }
  if (!shared) await page.locator('#size').selectOption('256');
  await page.locator('#pause').click();
  await page.evaluate(() => cloudFormationTest.startBenchmark());
  await page.waitForTimeout(1200);
  const report = await page.evaluate(() => cloudFormationTest.stopBenchmark());
  assert.ok(report.meanFps > 0 && report.simulationHz > 0 && report.p95Ms > 0);
  if (report.gpuTimings) {
    assert.ok(report.gpuTimings.computeMeanMs >= 0 && report.gpuTimings.renderMeanMs >= 0);
  }
  await page.screenshot({ path: 'artifacts/webgpu.png' });
  if (shared) {
    await page.locator('#orbit').click();
    await page.waitForFunction(() => Number(document.querySelector('#fps').textContent) > 0);
    await page.screenshot({ path: 'artifacts/orbit-webgpu.png' });
  }
  await page.evaluate(() => window.testGpuDevice.destroy());
  await page.getByRole('status').filter({ hasText: 'device was lost' }).waitFor();
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().activeBackend), 'cpu');
}

async function main() {
  await mkdir('artifacts', { recursive: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${prefix}`;
  const browserType = process.env.BROWSER_ENGINE === 'firefox' && !gpuTest && !volumeTouch ? firefox : chromium;
  const browser = await browserType.launch({
    channel: process.env.BROWSER_CHANNEL || (gpuTest ? 'chromium' : undefined),
    args: process.env.GPU_SOFTWARE === '1' ? ['--ignore-gpu-blocklist', '--enable-unsafe-webgpu',
      '--use-angle=swiftshader', '--use-vulkan=swiftshader', '--enable-features=Vulkan',
      '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'] : [],
  });
  try {
    const page = await browser.newPage(volumeTouch ? {
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    } : { viewport: { width: 1320, height: 880 } });
    if (gpuTest) await page.addInitScript(() => {
      if (!navigator.gpu) return;
      const requestDevice = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function (...args) {
        const device = await requestDevice.apply(this, args);
        window.testGpuDevice = device;
        return device;
      };
    });
    const errors = [];
    page.on('pageerror', error => {
      errors.push(error.message);
      if (process.env.DEBUG_BROWSER) console.log(error);
    });
    page.on('console', message => {
      if (message.type() === 'error' || /validation error/i.test(message.text())) errors.push(message.text());
      if (process.env.DEBUG_BROWSER) console.log(message.type(), message.text());
    });
    const assets = [];
    page.on('request', request => { if (request.url().includes('/assets/')) assets.push(request.url()); });
    if (volumeTest && gpuTest) await page.addInitScript(() => {
      localStorage.setItem('cloud-formation-test.settings.v1', '{"backend":"gpu"}');
    });
    await open(page, (volumeTest || volumeTouch || volumeParity || scenarioPreview || cumulusPreview) ? url : url + '?volume=0');
    if (volumeTest && gpuTest) await page.waitForFunction(() => cloudFormationTest.settings().activeBackend === 'gpu');
    if (volumeTouch) {
      await rotateVolume(page);
      await checkVolumeResolution(page);
    }
    if (volumeTouch || volumeParity) await checkWrapped(page, volumeParity);
    await (cumulusPreview ? previewCumulus(page) : scenarioPreview ? previewScenarios(page)
      : volumeTouch ? checkBrush(page, true, true) : volumeTest ? volume(page)
      : gpuTest ? gpu(page, volumeParity) : cpu(page));
    const release = await (await fetch(new URL('release.json', url))).json();
    assert.ok(assets.length > 3 && assets.every(asset => asset.startsWith(`${url}assets/${release.release}/`)));
    assert.deepEqual(errors, []);
    if (!gpuTest && !volumeTest && !volumeTouch && !scenarioPreview && !cumulusPreview) {
      const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true,
        isMobile: browserType === chromium });
      await touch.addInitScript(() => {
        const key = 'cloud-formation-test.settings.v1';
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
          view: 'section', slots: [{ section: { lift: 2.23 }, satellite: { moisture: .012 } }],
        }));
      });
      await open(touch, url + '?volume=0');
      assert.equal(await touch.locator('#lift').inputValue(), '2.23');
      await touch.locator('#satellite').click();
      assert.equal(await touch.locator('#moisture').inputValue(), '0.012');
      await checkBrush(touch, browserType === chromium);
      await touch.close();
      const fallback = await browser.newPage();
      await fallback.addInitScript(() => {
        Object.defineProperty(navigator, 'gpu', { value: undefined });
        Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage is blocked'); } });
        WebAssembly.validate = () => false;
      });
      const scalar = fallback.waitForResponse(response => response.url().endsWith('/cloud-scalar.wasm'));
      await open(fallback, url);
      assert.ok((await scalar).ok());
      await fallback.locator('#backend').selectOption('gpu');
      await fallback.getByRole('status').filter({ hasText: 'Using CPU' }).waitFor();
      assert.equal(await fallback.locator('#backend').inputValue(), 'cpu');
      await fallback.getByRole('button', { name: 'Preset 3', exact: true }).click();
      assert.equal(await fallback.evaluate(() => cloudFormationTest.settings().slot), 2);
    }
    if (volumeTouch) console.log('Touch painting and cross-view pin placement passed in the shared volume.');
    else if (gpuTest && !volumeTest) console.log('WebGPU and CPU weather parity passed.');
    else if (!volumeTest) console.log('Browser controls, rendering, and fallback passed.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
