const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { mkdir, readFile } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const { cpus, platform, release: osRelease } = require('node:os');
const { chromium, firefox } = require('@playwright/test');

const gpuTest = process.argv.includes('--gpu');
const volumeTest = process.argv.includes('--volume');
const volumeTouch = process.argv.includes('--volume-touch');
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
  await page.locator('#backend:enabled').waitFor();
  assert.equal(await page.locator('#pause').isEnabled(), true, await page.locator('#status').textContent());
  await page.locator('#pause').click();
}

async function selectScenario(page, scenario) {
  await page.locator('#scenario').selectOption(scenario);
  await page.locator('#load-scenario').click();
}

async function previewScenarios(page) {
  await page.locator('#orbit').click();
  await page.locator('#pause').click();
  for (const scenario of ['cumulus', 'stratus', 'stratocumulus', 'storm', 'cirrus']) {
    await selectScenario(page, scenario);
    await page.waitForFunction(target => cloudFormationTest.settings().tick >= target, scenario === 'storm' ? 900 : 600);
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
      const ground = fields.subarray((levels - 1) * columns * 10, levels * columns * 10);
      return { dimensions, length: fields.length, valid: fields.every(Number.isFinite),
        heated: ground.some((value, index) => index % 10 === 4 && value > 0) };
    }), { dimensions: [width, height, width], length: width * height * width * 10, valid: true, heated: true });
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


async function snapshot(page) {
  return page.evaluate(async () => {
    const { fields } = await cloudFormationTest.snapshot({ full: true });
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', fields)));
  });
}

async function advance(page, count) {
  const target = await page.evaluate(count => {
    const { tick } = cloudFormationTest.settings();
    for (let step = 0; step < count; step++) document.querySelector('#step').click();
    return tick + count;
  }, count);
  await page.waitForFunction(tick => cloudFormationTest.settings().tick === tick, target);
}

async function selectBackend(page, mode) {
  await page.locator('#backend').selectOption(mode);
  await page.waitForFunction(mode => cloudFormationTest.settings().activeBackend === mode ||
    document.querySelector('#status').textContent.includes('Using CPU'), mode);
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().activeBackend), mode,
    await page.locator('#status').textContent());
}

async function checkPresets(page) {
  const slot = name => page.getByRole('button', { name, exact: true });
  await page.locator('#size').selectOption('32');
  for (const [key, value] of Object.entries({ mixing: .045, condensation: .21, evaporation: .17, rain: .5,
    convectionFeedback: .50, latentHeat: .20, opacity: 2.6 })) {
    await page.locator('#' + key).fill(String(value));
  }
  for (const name of ['cumulus', 'stratus', 'stratocumulus', 'storm', 'cirrus']) {
    await selectScenario(page, name);
    const settings = await page.evaluate(() => cloudFormationTest.settings().parameters);
    const { mixing, condensation, evaporation, rain, convectionFeedback, latentHeat, opacity } = settings;
    assert.deepEqual([mixing, condensation, evaporation, rain, convectionFeedback, latentHeat, opacity],
      [.045, .21, .17, .5, .50, .20, 2.6]);
    assert.ok(!Object.hasOwn(settings, 'cloudBase'));
    const initial = await snapshot(page);
    await advance(page, 60);
    const evolved = await snapshot(page);

    await slot('Preset 2').click();
    const manual = await page.evaluate(settings => {
      for (const [key, value] of Object.entries(settings)) {
        const slider = document.getElementById(key);
        slider.value = value;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return cloudFormationTest.settings().parameters;
    }, settings);
    assert.deepEqual(manual, settings);
    await page.locator('#restart').click();
    assert.deepEqual(await snapshot(page), initial, name + ' initial state from manually set sliders');
    await advance(page, 60);
    assert.deepEqual(await snapshot(page), evolved, name + ' state after 60 ticks with manually set sliders');
    await slot('Preset 1').click();
  }
  await page.locator('#reset').click();
}

async function checkViews(page, canvasId) {
  const canvas = page.locator(canvasId);
  await page.locator('#field').selectOption('vapour');
  await page.locator('#restart').click();
  await advance(page, 1);
  const state = await snapshot(page);
  await page.locator('#satellite').click();
  assert.equal(await page.locator('#section-depth').isVisible(), false);
  await page.locator('#section').click();
  const depth = page.getByRole('slider', { name: 'Cross-section depth' });
  await depth.fill('0');
  const first = await canvas.screenshot();
  await depth.fill('100');
  assert.equal(await depth.getAttribute('aria-valuetext'), '100%');
  assert.notDeepEqual(await canvas.screenshot(), first, 'Moving the slider shows a different slice');
  await page.locator('#orbit').click();
  assert.deepEqual(await snapshot(page), state, 'Views share one atmosphere');
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), 1);
  await page.locator('#field').selectOption('precipitation');
  assert.equal(await page.locator('.precip-key').isVisible(), true);
  assert.deepEqual(await snapshot(page), state, 'The precipitation display uses the same atmosphere');
  await page.locator('#field').selectOption('cloud');
}

async function checkThinCloudRendering(page) {
  const [clear, thin] = await page.evaluate(async () => {
    const assets = document.querySelector('script[type="module"]').src;
    const [{ cpuRenderer }, { orbitCamera }] = await Promise.all([
      import(new URL('cpu.js', assets)),
      import(new URL('orbit.js', assets)),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 96;
    const renderer = cpuRenderer(canvas);
    const camera = orbitCamera({}, () => true, () => {});
    const pose = camera.parameters(canvas.width, canvas.height, 2.25, false, 32, 0);
    const dimensions = [32, 16, 32];
    const state = new Uint8Array(32 * 16 * 32 * 4);
    const gl = canvas.getContext('webgl2');
    return [0, 2].map(cloudWater => {
      for (let i = 1; i < state.length; i += 4) state[i] = cloudWater;
      renderer.orbit(() => state, { dimensions }, 0, pose);
      const pixel = new Uint8Array(4);
      gl.readPixels(canvas.width / 2, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return [...pixel];
    });
  });
  assert.ok(thin[0] > clear[0] + 10, 'Thin condensate contributes visible light to the 3D view');
}

async function checkLightingOcclusion(page) {
  const [groundLight, groundShadow, clearAir, shadowedAir] = await page.evaluate(async () => {
    const assets = document.querySelector('script[type="module"]').src;
    const [{ cpuRenderer }, { orbitCamera }] = await Promise.all([
      import(new URL('cpu.js', assets)),
      import(new URL('orbit.js', assets)),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 96;
    const renderer = cpuRenderer(canvas);
    const camera = orbitCamera({}, () => true, () => {});
    const gl = canvas.getContext('webgl2');
    const dimensions = [32, 16, 32];
    const empty = new Uint8Array(32 * 16 * 32 * 4);
    const blocker = empty.slice();
    for (let z = 12; z < 20; z++) for (let y = 3; y < 6; y++) for (let x = 12; x < 20; x++) {
      blocker[((z * 16 + y) * 32 + x) * 4 + 1] = 220;
    }
    const read = (state, pose, x, y) => {
      renderer.orbit(() => state, { dimensions }, 0, pose);
      const pixel = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return pixel[0];
    };
    const overhead = camera.parameters(128, 96, 2.25, false, 32, 0, 90);
    const level = camera.parameters(128, 96, 2.25, false, 32, 0, 22);
    level.set([0,0,1,2.25, 1,0,0,2.026667, 0,1,0,1.52]);
    return [read(empty, overhead, 64, 31), read(blocker, overhead, 64, 31),
      read(empty, level, 46, 48), read(blocker, level, 46, 48)];
  });
  assert.ok(groundLight - groundShadow > 6, `Clouds darken the ground beneath them (${groundLight}, ${groundShadow})`);
  assert.ok(clearAir - shadowedAir > 5, `Cloud shadows reduce scattered light in otherwise clear air (${clearAir}, ${shadowedAir})`);
}

async function checkPrecipitationRendering(page) {
  const [rain, snow, hail, bow, wrongAngle, dryAngle, iceAngle] = await page.evaluate(async () => {
    const assets = document.querySelector('script[type="module"]').src;
    const [{ cpuRenderer }, { orbitCamera }] = await Promise.all([
      import(new URL('cpu.js', assets)),
      import(new URL('orbit.js', assets)),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 96;
    const renderer = cpuRenderer(canvas);
    const camera = orbitCamera({}, () => true, () => {});
    const gl = canvas.getContext('webgl2');
    const dimensions = [32, 16, 32];
    const empty = new Uint8Array(32 * 16 * 32 * 4);
    const fill = lane => {
      const data = empty.slice();
      for (let i = lane; i < data.length; i += 4) data[i] = 39;
      return data;
    };
    const water = fill(3), snowWater = fill(0), hailWater = fill(1);
    const read = (liquid, frozen, sunAngle, cameraBasis) => {
      const pose = camera.parameters(128, 96, 2.25, false, 32, 0, sunAngle);
      if (cameraBasis) pose.set(cameraBasis);
      renderer.orbit(() => liquid, { dimensions }, 0, pose, () => frozen);
      const pixel = new Uint8Array(4);
      gl.readPixels(64, 48, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return [...pixel];
    };
    const ordinary = [read(water, empty), read(empty, snowWater), read(empty, hailWater), read(water, empty, 22)];
    // With the Sun at 22°, this basis puts the centre ray 41.4° from the antisolar axis.
    const bowView = [.895346, .420478, .14681, 2.25, .161809, 0, -.986822, 2.026667,
      -.414937, .907303, -.068037, 1.52];
    return [...ordinary.slice(0, 3), read(water, empty, 22, bowView), ordinary[3],
      read(empty, empty, 22, bowView), read(empty, snowWater, 22, bowView)];
  });
  assert.ok(rain[2] - rain[0] > 30 && snow[0] - rain[0] > 30 && hail[2] - hail[1] > 25,
    `Rain, snow and hail have distinct colours (${rain}, ${snow}, ${hail})`);
  const greenBand = pixel => pixel[1] - Math.max(pixel[0], pixel[2]);
  assert.ok(bow[1] - wrongAngle[1] > 20 && greenBand(bow) - greenBand(wrongAngle) > 20 &&
    [wrongAngle, dryAngle, iceAngle].every(pixel => greenBand(pixel) < 5),
    `The primary bow requires liquid rain at the antisolar angle (${bow}, ${wrongAngle}, ${dryAngle}, ${iceAngle})`);
}

async function checkSettingInfo(page) {
  await page.locator('#section').click();
  const before = await snapshot(page);
  const settings = await page.evaluate(() => cloudFormationTest.settings().parameters);
  const controls = await page.locator('#clouds-panel input:visible, #clouds-panel select:visible').evaluateAll(inputs => inputs.map(input => ({
    id: input.id,
    title: input.getAttribute('aria-label') ?? input.labels[0]?.textContent,
    hasHelp: input.labels[0]?.nextElementSibling?.classList.contains('setting-info-button'),
  })));
  const dialog = page.getByRole('dialog');
  for (const { id, title, hasHelp } of controls) {
    assert.ok(hasHelp, id + ' has an info button by its label');
    const button = page.getByRole('button', { name: 'About ' + title, exact: true });
    await button.click();
    await dialog.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.ok(await dialog.locator('#setting-info-physical').textContent());
    assert.ok(await dialog.locator('#setting-info-model').textContent());
    assert.match(await dialog.getByRole('link').getAttribute('href'), /^https:\/\//);
    assert.equal(await dialog.getByRole('link').getAttribute('target'), '_blank');
    await dialog.getByRole('button', { name: 'Close' }).click();
  }

  const heating = page.getByRole('button', { name: 'About Solar ground heating' });
  await heating.focus();
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await heating.evaluate(button => button === document.activeElement));
  assert.deepEqual(await page.evaluate(() => cloudFormationTest.settings().parameters), settings);
  assert.deepEqual(await snapshot(page), before);
}

async function checkLighting(page, canvasId) {
  const canvas = page.locator(canvasId);
  const render = async name => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return canvas.screenshot({
      path: `artifacts/lighting-${canvasId.slice(1)}-${name}.png`,
      style: '#viewport .viewport-top, #legend { visibility: hidden !important; }',
    });
  };
  const lighting = page.getByRole('complementary', { name: 'Simulation settings', exact: true })
    .getByRole('region', { name: 'Lighting', exact: true });
  const toggle = lighting.getByRole('checkbox', { name: 'Dynamic lighting' });
  const angle = lighting.getByRole('slider', { name: 'Sun angle' });
  await page.locator('#orbit').click();
  await page.locator('#size').selectOption('32');
  await selectScenario(page, 'cumulus');
  await advance(page, 300);
  assert.equal(await page.locator('#rainbow-view').count(), 0);
  const original = await snapshot(page);
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await angle.isDisabled(), true);
  const daylight = await render('standard');
  await toggle.check();
  const frames = [];
  for (const [degrees, label] of [[0, 'Sunrise'], [22, 'Morning'], [90, 'Noon'], [180, 'Sunset']]) {
    await angle.fill(String(degrees));
    assert.equal(await angle.getAttribute('aria-valuetext'), `${degrees}° · ${label}`);
    frames.push(await render(label.toLowerCase()));
  }
  assert.ok(!frames[0].equals(frames[2]), 'Sunrise and noon produce distinct renders');
  assert.ok(!frames[0].equals(frames[3]), 'Sunrise and sunset light the scene from different directions');
  assert.ok(!frames[2].equals(daylight), 'The lighting toggle enables an alternate render');
  assert.deepEqual(await snapshot(page), original, 'Sun angle changes leave the paused atmosphere unchanged');

  const sunHelp = page.getByRole('button', { name: 'About Sun angle' });
  await sunHelp.click();
  const dialog = page.getByRole('dialog', { name: 'Sun angle' });
  assert.match(await dialog.getByRole('link').getAttribute('href'), /^https:\/\/science\.nasa\.gov\//);
  await dialog.getByRole('button', { name: 'Close' }).click();

  await toggle.uncheck();
  const restored = await render('restored');
  if (!restored.equals(daylight)) {
    const error = await page.evaluate(async images => {
      const pixels = async source => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(source), c => c.charCodeAt(0))]));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const [before, after] = await Promise.all(images.map(pixels));
      if (before.length !== after.length) return Infinity;
      return before.reduce((sum, value, i) => sum + Math.abs(value - after[i]), 0) / before.length;
    }, [daylight.toString('base64'), restored.toString('base64')]);
    // Software and hardware compositors can dither the same colours differently.
    assert.ok(error < .1, `Switching lighting off restores the standard render (mean pixel error ${error})`);
  }
  await page.locator('#field').selectOption('vapour');
  assert.equal(await toggle.isVisible(), false);
  await page.locator('#field').selectOption('cloud');
  await page.locator('#satellite').click();
  assert.equal(await toggle.isVisible(), false);
  await page.locator('#orbit').click();
}

async function rotateVolume(page) {
  const canvas = page.locator('#cpu');
  assert.equal(await page.locator('#orbit').getAttribute('aria-pressed'), 'true');
  await page.locator('#field').selectOption('vapour');
  const initial = await snapshot(page);
  const before = await canvas.screenshot();
  const bounds = await canvas.boundingBox();
  const point = fraction => [{ x: Math.round(bounds.x + bounds.width * fraction),
    y: Math.round(bounds.y + bounds.height * .5) }];
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(.25) });
  for (const position of [.32, .41, .50, .59, .68, .75]) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(position) });
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.notDeepEqual(await canvas.screenshot({ path: 'artifacts/orbit-mobile.png' }), before,
    'A finger drag rotates the rendered view');
  assert.deepEqual(await snapshot(page), initial, 'Dragging leaves the paused atmosphere untouched');
  await page.locator('#reset-camera').click();
  assert.deepEqual(await canvas.screenshot(), before);
}

async function checkLegacySettings(page, url) {
  await page.addInitScript(() => {
    const key = 'cloud-formation-test.settings.v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      view: 'satellite', volumeView: 'section', worldMode: 'edges', size: 1024, volumeSize: 32, backend: 'cpu',
      seed: 17, field: 'vapour',
      slots: [
        { section: { lift: 2.23 }, wrapped: {
          lift: 1.73, moisture: .004, convectionFeedback: .35, cloudBase: .25,
        }, brush: { kind: 1 } },
        { section: { moisture: .025 }, satellite: { moisture: .012 }, scenario: 'storm' },
      ],
    }));
  });
  await open(page, url + '?volume=0');
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().preferredBackend), 'gpu');
  assert.equal(await page.locator('#world-mode, #brush-tool, #pin-tool, #cloudBase').count(), 0);
  assert.equal(await page.locator('#section').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#lift').inputValue(), '1.73');
  assert.equal(await page.locator('#moisture').inputValue(), '0.004');
  assert.equal(await page.locator('#convectionFeedback').inputValue(), '0.35');
  assert.equal(await page.locator('#latentHeat').inputValue(), '0.35');
  assert.equal(await page.locator('#size').inputValue(), '32');
  assert.equal(await page.locator('#seed').inputValue(), '17');
  assert.equal(await page.locator('#field').inputValue(), 'vapour');
  await page.getByRole('button', { name: 'Preset 2', exact: true }).click();
  assert.equal(await page.locator('#lift').inputValue(), '0.79');
  await page.getByRole('button', { name: 'Preset 1', exact: true }).click();
  await page.locator('#lift').fill('1.67');
  await page.reload();
  await page.locator('#pause:enabled').waitFor();
  assert.equal(await page.locator('#section').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#lift').inputValue(), '1.67');
  assert.equal(await page.locator('#size').inputValue(), '32');
}

async function cpu(page, browser, url) {
  await checkVolumeResolution(page);
  await checkViews(page, '#cpu');
  await checkThinCloudRendering(page);
  await checkLightingOcclusion(page);
  await checkPrecipitationRendering(page);
  await checkLighting(page, '#cpu');
  await checkPresets(page);
  await checkSettingInfo(page);
  const phase = await page.evaluate(() => cloudFormationTest.settings().forcingPhase);
  await page.locator('#sourceCycle').fill('20');
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().forcingPhase), phase);
  await advance(page, 1);
  assert.ok(Math.abs(await page.evaluate(() => cloudFormationTest.settings().forcingPhase) - phase - 1 / 1200) < 1e-9);

  const legacy = await browser.newPage();
  await checkLegacySettings(legacy, url);
  await legacy.close();
  const fallback = await browser.newPage();
  await fallback.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage is blocked'); } });
    WebAssembly.validate = () => false;
  });
  const scalar = fallback.waitForResponse(response => response.url().endsWith('/cloud-scalar.wasm'));
  await open(fallback, url);
  assert.ok((await scalar).ok());
  await fallback.getByRole('status').filter({ hasText: 'Using CPU' }).waitFor();
  assert.equal(await fallback.locator('#backend').inputValue(), 'cpu');
  assert.equal(await fallback.evaluate(() => cloudFormationTest.settings().preferredBackend), 'gpu');
  await advance(fallback, 1);
  await fallback.close();
}

async function gpu(page) {
  for (const name of ['cumulus', 'stratus', 'stratocumulus', 'storm', 'cirrus', 'snow', 'hail', 'sunshower']) {
    await selectBackend(page, 'cpu');
    await selectScenario(page, name);
    await page.evaluate(() => { window.cpuFixtures = []; });
    for (const tick of [0, 1, 60]) {
      if (tick) await advance(page, tick === 1 ? 1 : 59);
      await page.evaluate(async tick => {
        window.cpuFixtures[tick] = (await cloudFormationTest.snapshot({ full: true })).fields;
      }, tick);
    }
    await selectBackend(page, 'gpu');
    for (const tick of [0, 1, 60]) {
      assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), tick === 60 ? 1 : 0);
      if (tick) await advance(page, tick === 1 ? 1 : 59);
      const error = await page.evaluate(async tick => {
        const { fields } = await cloudFormationTest.snapshot({ full: true });
        const expected = window.cpuFixtures[tick];
        if (fields.length !== expected.length) return Infinity;
        let worst = 0;
        for (let i = 0; i < fields.length; i++) worst = Math.max(worst, Math.abs(fields[i] - expected[i]));
        return worst;
      }, tick);
      assert.ok(error <= (tick === 0 ? 0 : 1e-4), `${name} CPU/WebGPU parity at tick ${tick}, max error ${error}`);
    }
  }
  await selectScenario(page, 'cumulus');
  await checkVolumeResolution(page);
  await checkViews(page, '#gpu');
  await page.locator('#gpu').screenshot({ path: 'artifacts/orbit-webgpu.png' });
  await checkLighting(page, '#gpu');
  await page.evaluate(() => window.testGpuDevice.destroy());
  await page.getByRole('status').filter({ hasText: 'device was lost' }).waitFor();
  assert.equal(await page.evaluate(() => cloudFormationTest.settings().activeBackend), 'cpu');
}

async function checkDroplets(page, withGpu) {
  if (!withGpu) await page.evaluate(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  const cloudTick = await page.evaluate(() => cloudFormationTest.settings().tick);
  const tab = page.getByRole('tab', { name: 'Droplets' });
  await tab.click();
  await page.locator('#droplets-pause:enabled').click();
  assert.equal(await tab.getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#clouds-panel').isVisible(), false);
  assert.equal(await page.locator('#droplets-backend').inputValue(), withGpu ? 'gpu' : 'cpu',
    await page.locator('#droplets-status').textContent());
  if (!withGpu) await page.locator('#droplets-status').filter({ hasText: 'Using CPU' }).waitFor();
  await page.locator('#droplets-size').selectOption('64');
  assert.equal(await page.locator('#droplets-tick').textContent(), '0');
  assert.ok(Number(await page.locator('#droplets-count').textContent()) > 0);
  assert.deepEqual(await page.evaluate(() => {
    const { width, height } = dropletFormationTest.snapshot();
    return [width, height];
  }), [64, 40]);

  const advance = async () => {
    for (let i = 0; i < 18; i++) await page.locator('#droplets-step').click();
    await page.waitForFunction(() => dropletFormationTest.snapshot().tick === 18);
  };
  if (withGpu) {
    for (const name of ['rain', 'snow', 'fog']) {
      await page.locator('#droplets-backend').selectOption('gpu');
      await page.locator('#droplets-scenario').selectOption(name);
      await page.locator('#droplets-load').click();
      if (name === 'snow') {
        assert.equal(await page.locator('#droplets-temperature').inputValue(), '-5');
        assert.ok(Number(await page.locator('#droplets-crystals').textContent()) > 0);
      }
      if (name === 'fog') {
        assert.equal(await page.locator('#droplets-cooling').inputValue(), '2');
        assert.equal(await page.locator('#droplets-count').textContent(), '0');
      }
      await advance();
      if (name === 'fog') assert.ok(Number(await page.locator('#droplets-count').textContent()) > 0);
      await page.evaluate(() => { window.dropletGpuState = dropletFormationTest.snapshot().state; });
      await page.locator('#droplets-backend').selectOption('cpu');
      assert.equal(await page.locator('#droplets-tick').textContent(), '18');
      await page.locator('#droplets-restart').click();
      await advance();
      assert.equal(await page.evaluate(() => dropletFormationTest.snapshot().state.findIndex(
        (value, i) => value !== window.dropletGpuState[i])), -1, name + ' CPU and GPU grid states match exactly');
    }
    await page.locator('#droplets-backend').selectOption('gpu');
    await page.locator('#droplets-restart:enabled').waitFor();
    await page.evaluate(() => window.testGpuDevice.destroy());
    await page.locator('#droplets-status').filter({ hasText: 'WebGPU device was lost' }).waitFor();
    assert.equal(await page.locator('#droplets-backend').inputValue(), 'cpu');
    assert.equal(await page.locator('#droplets-tick').textContent(), '18');
  } else {
    await page.locator('#droplets-scenario').selectOption('virga');
    await page.locator('#droplets-load').click();
    assert.equal(await page.locator('#droplets-subcloud').inputValue(), '30');
    await page.locator('#droplets-subcloud').fill('44');
    await page.getByRole('button', { name: 'About Below-cloud humidity' }).click();
    const dialog = page.getByRole('dialog', { name: 'Below-cloud humidity' });
    assert.match(await dialog.getByRole('link').getAttribute('href'), /^https:\/\//);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'About Surface cooling' }).click();
    const coolingHelp = page.getByRole('dialog', { name: 'Surface cooling' });
    assert.match(await coolingHelp.getByRole('link').getAttribute('href'), /fog-radiation$/);
    await coolingHelp.getByRole('button', { name: 'Close' }).click();
    await page.locator('#droplets-vapour').click();
    await page.locator('#droplets-step').click();
    await page.waitForFunction(() => dropletFormationTest.snapshot().tick === 1);
    await page.getByRole('tab', { name: 'Clouds' }).click();
    assert.equal(await page.evaluate(() => cloudFormationTest.settings().tick), cloudTick);
    await page.getByRole('tab', { name: 'Clouds' }).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await tab.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#droplets-tick').textContent(), '1');
    assert.equal(await page.locator('#droplets-subcloud').inputValue(), '44');
    await page.locator('#droplets-viewport').screenshot({ path: 'artifacts/droplets.png' });
    await page.reload();
    await page.locator('#droplets-pause:enabled').waitFor();
    assert.equal(await tab.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#droplets-subcloud').inputValue(), '44');
    assert.equal(await page.evaluate(() => typeof cloudFormationTest), 'undefined');
  }
}

async function volume(page) {
  await selectScenario(page, 'storm');
  await page.locator('#pause').click();
  await page.waitForFunction(() => cloudFormationTest.settings().tick > 12);
  await page.evaluate(() => cloudFormationTest.startBenchmark());
  await page.waitForTimeout(60_000);
  const report = await page.evaluate(() => cloudFormationTest.stopBenchmark());
  console.log(JSON.stringify({ cpu: cpus()[0]?.model, os: `${platform()} ${osRelease()}`,
    backend: gpuTest ? 'gpu' : 'cpu', browser: await page.evaluate(() => navigator.userAgent), ...report }));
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
    const mobile = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
    const page = await browser.newPage(volumeTouch ? mobile : { viewport: { width: 1320, height: 880 } });
    if (!gpuTest) await page.addInitScript(() => {
      const key = 'cloud-formation-test.settings.v1';
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ preferredBackend: 'cpu' }));
    });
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

    await open(page, url);
    if (gpuTest) {
      assert.equal(await page.evaluate(() => cloudFormationTest.settings().activeBackend), 'gpu',
        'A fresh session starts on WebGPU');
      assert.equal(await page.locator('#backend').inputValue(), 'gpu');
      assert.ok(!assets.some(asset => asset.endsWith('.wasm')), 'GPU startup does not load CPU Wasm');
      if (!volumeTest) {
        await selectBackend(page, 'cpu');
        await open(page, url);
        assert.equal(await page.evaluate(() => cloudFormationTest.settings().activeBackend), 'cpu',
          'An explicit CPU choice survives a reload');
      }
    }
    if (volumeTouch) {
      await rotateVolume(page);
      await checkViews(page, '#cpu');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.locator('#section').click();
      await page.screenshot({ path: 'artifacts/cross-section-mobile.png', fullPage: true });

      const popupPage = await browser.newPage(mobile);
      await open(popupPage, url);
      await popupPage.locator('#section').click();
      const info = popupPage.getByRole('button', { name: 'About Cross-section depth' });
      await info.scrollIntoViewIfNeeded();
      await info.tap();
      const dialog = popupPage.getByRole('dialog', { name: 'Cross-section depth' });
      await dialog.waitFor();
      const bounds = await dialog.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
      await dialog.getByRole('button', { name: 'Close' }).tap();
      await dialog.waitFor({ state: 'hidden' });
      await popupPage.getByRole('tab', { name: 'Droplets' }).tap();
      await popupPage.locator('#droplets-pause:enabled').waitFor();
      assert.ok(await popupPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await popupPage.screenshot({ path: 'artifacts/droplets-mobile.png', fullPage: true });
      await popupPage.close();
    } else {
      await (cumulusPreview ? previewCumulus(page) : scenarioPreview ? previewScenarios(page)
        : volumeTest ? volume(page) : gpuTest ? gpu(page) : cpu(page, browser, url));
      if (!cumulusPreview && !scenarioPreview && !volumeTest) await checkDroplets(page, gpuTest);
    }
    const release = await (await fetch(new URL('release.json', url))).json();
    assert.ok(assets.length > 3 && assets.every(asset => asset.startsWith(`${url}assets/${release.release}/`)));
    assert.deepEqual(errors, []);
    if (!volumeTest && !scenarioPreview && !cumulusPreview) {
      console.log(volumeTouch ? 'Touch rotation and volume views passed.'
        : gpuTest ? 'Cloud and droplet WebGPU/CPU parity, resolution and fallback passed.'
        : 'Browser tabs, views, presets, setting popups, saved settings, resolution and fallback passed.');
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
