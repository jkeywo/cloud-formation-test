import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cleanParameters, independentSettings, scenarios, weatherCellStride as stride,
  weatherParameterCount, weatherTick, weatherWorld } from '../web/model.js';

const { instance } = await WebAssembly.instantiate(await readFile(process.argv[2]));
const wasm = instance.exports;
const sharedGrid = [64, 32, 64];
const packingGrid = [32, 16, 32];

function simulate(dimensions, seed, settings, ticks, after, packed = true) {
  const { state } = weatherWorld(dimensions, seed, settings);
  const upload = wasm.weather_upload_state(state.length / stride);
  assert.ok(upload);
  new Float32Array(wasm.memory.buffer, upload, state.length).set(state);
  if (packed) wasm.weather_prepare_wrapped(...dimensions);
  const config = new Float32Array(wasm.memory.buffer, wasm.weather_parameters(), weatherParameterCount);
  const snapshot = () => new Float32Array(wasm.memory.buffer, wasm.weather_state(), state.length);
  for (let tick = 0; tick < ticks; tick++) {
    config.set(weatherTick(settings, dimensions, seed, tick / (60 * settings.sourceCycle)));
    wasm.weather_tick();
    after?.(tick + 1, snapshot);
  }
  return snapshot().slice();
}

for (const [name, recipe] of Object.entries(scenarios)) {
  assert.ok(independentSettings.every(key => !Object.hasOwn(recipe, key)));
  const settings = cleanParameters(recipe);
  const manual = Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, Number(String(value))]));
  const initial = simulate(packingGrid, 7, settings, 0);
  assert.ok(initial.every((value, i) => {
    const channel = i % stride;
    return channel === 0 ? value >= 0 : value === (channel >= 5 && channel <= 7 ? .5 : 0);
  }),
    name + ' starts as clear, still air');
  assert.deepEqual(initial, simulate(packingGrid, 7, manual, 0));
  const after = simulate(packingGrid, 7, settings, 60);
  assert.deepEqual(after, simulate(packingGrid, 7, manual, 60));
  assert.ok(after.every(Number.isFinite));
  assert.notDeepEqual(initial, after);
  assert.notDeepEqual(after, simulate(packingGrid, 8, settings, 60));
}

function cyclicSpan(occupied, length) {
  const points = Array.from(occupied).sort((a, b) => a - b);
  let gap = points[0] + length - points.at(-1);
  for (let i = 1; i < points.length; i++) gap = Math.max(gap, points[i] - points[i - 1]);
  return length + 1 - gap;
}

function cloudShape(state, [w, h, d]) {
  const plane = w * h;
  const cloudy = new Uint8Array(plane * d);
  const profile = new Uint32Array(h);
  let ice = 0, lowRain = 0;
  for (let cell = 0; cell < cloudy.length; cell++) {
    const altitude = h - 1 - Math.floor(cell / w) % h;
    const offset = cell * stride;
    if (altitude <= 8 && state[offset + 3] >= .035) lowRain++;
    if (state[offset + 1] + state[offset + 2] < .035) continue;
    cloudy[cell] = 1;
    profile[altitude]++;
    if (state[offset + 2] > state[offset + 1]) ice++;
  }
  const visited = new Uint8Array(cloudy.length);
  const components = [];
  let total = 0, puffs = 0;
  for (let i = 0; i < cloudy.length; i++) {
    if (!cloudy[i] || visited[i]) continue;
    const queue = [i];
    visited[i] = 1;
    let base = h, top = 0;
    const columns = new Set(), layers = new Set();
    for (let j = 0; j < queue.length; j++) {
      const cell = queue[j], x = cell % w, y = Math.floor(cell / w) % h, z = Math.floor(cell / plane);
      total++;
      base = Math.min(base, h - 1 - y);
      top = Math.max(top, h - 1 - y);
      columns.add(x);
      layers.add(z);
      for (const neighbour of [
        x > 0 ? cell - 1 : cell + w - 1, x < w - 1 ? cell + 1 : cell - w + 1,
        y > 0 ? cell - w : -1, y < h - 1 ? cell + w : -1,
        z > 0 ? cell - plane : cell + (d - 1) * plane,
        z < d - 1 ? cell + plane : cell - (d - 1) * plane,
      ]) {
        if (!cloudy[neighbour] || visited[neighbour]) continue;
        visited[neighbour] = 1;
        queue.push(neighbour);
      }
    }
    const height = top - base + 1;
    const xSpan = cyclicSpan(columns, w), zSpan = cyclicSpan(layers, d);
    const width = Math.max(xSpan, zSpan), breadth = Math.min(xSpan, zSpan);
    components.push({ size: queue.length, base, top, width, breadth });
    if (queue.length >= 70 && base >= 5 && height >= 4 && width <= 3 * height) puffs++;
  }
  return { cloudy, total, puffs, profile, components, ice, lowRain };
}

const cumulus = cleanParameters(scenarios.cumulus);
for (const seed of [1, 7, 42]) {
  let firstCloudTop = -1;
  let periodsWithPuffs = 0;
  let past;
  const quadrants = new Set();
  simulate(sharedGrid, seed, cumulus, 660, (tick, snapshot) => {
    if (tick % 12 !== 0) return;
    const state = snapshot();
    const [w, h, d] = sharedGrid;
    let base = h, top = -1;
    for (let cell = 0; cell < state.length / stride; cell++) {
      const altitude = h - 1 - Math.floor(cell / w) % h;
      const liquid = state[cell * stride + 1], ice = state[cell * stride + 2];
      if (liquid + ice >= .015) {
        base = Math.min(base, altitude);
        top = Math.max(top, altitude);
      }
      const x = cell % w, z = Math.floor(cell / (w * h));
      if (Math.min(x, w - 1 - x, z, d - 1 - z) >= 8 && altitude >= 6 && liquid >= .035) {
        quadrants.add(Number(x >= w / 2) + 2 * Number(z >= d / 2));
      }
    }
    assert.ok(base > 0, `Seed ${seed} keeps the surface clear, tick ${tick}`);
    if (firstCloudTop < 0 && top >= 0) {
      firstCloudTop = top;
      assert.ok(top - base <= 4 && tick <= 120, 'Cumulus first appears as shallow, elevated patches');
    }
    if (![420, 540, 600, 660].includes(tick)) return;
    assert.ok(firstCloudTop > 0 && top > firstCloudTop + 4, 'Cumulus develops upward above clear air');
    const shape = cloudShape(state, sharedGrid);
    assert.ok(shape.total > 0 && Math.max(...shape.profile) < w * d / 4,
      `Seed ${seed} keeps Cumulus coverage patchy at tick ${tick}`);
    if (shape.puffs >= 2) periodsWithPuffs++;
    if (past) {
      const formed = shape.cloudy.reduce((count, cloudy, i) => count + (cloudy && !past.cloudy[i]), 0);
      const cleared = past.cloudy.reduce((count, cloudy, i) => count + (cloudy && !shape.cloudy[i]), 0);
      assert.ok(formed > shape.total * .10 && cleared > past.total * .10, 'Puffs form and clear over time');
    }
    past = shape;
  });
  assert.ok(periodsWithPuffs >= 2, `Seed ${seed} repeatedly develops separate puffs`);
  assert.equal(quadrants.size, 4, 'Cumulus develops throughout the interior over time');
}
const unheated = simulate(sharedGrid, 1, { ...cumulus, lift: 0 }, 540);
assert.equal(cloudShape(unheated, sharedGrid).puffs, 0, 'Ground heating drives detached Cumulus puffs');

for (const seed of [1, 7]) {
  const shape = (name, ticks = 600) => cloudShape(
    simulate(sharedGrid, seed, cleanParameters(scenarios[name]), ticks), sharedGrid);

  const stratus = shape('stratus');
  const sheet = stratus.components.find(component => component.size >= stratus.total * .95);
  assert.ok(sheet && sheet.base >= 6 && sheet.top <= 15 && sheet.top - sheet.base <= 6 &&
    Math.max(...stratus.profile) > 3400, `Seed ${seed} forms a broad, raised stratus sheet`);

  const stratocumulus = simulate(sharedGrid, seed, cleanParameters(scenarios.stratocumulus), 600);
  const deck = cloudShape(stratocumulus, sharedGrid);
  assert.ok(deck.profile.slice(0, 6).every(count => count === 0) && Math.max(...deck.profile) < 1400 &&
    deck.components.filter(cloud => cloud.size > 150 && cloud.top <= 13).length >= 2,
    `Seed ${seed} forms a broken, elevated stratocumulus deck`);
  let cooling = 0;
  for (let i = 0; i < stratocumulus.length; i += stride) {
    if (stratocumulus[i + 1] > .035 && stratocumulus[i + 4] < -.04) cooling++;
  }
  assert.ok(cooling > 500, `Seed ${seed} develops cold liquid-cloud regions`);

  const storm = shape('storm', 900);
  assert.ok(storm.profile[0] === 0 && storm.components.some(c => c.base <= 6 && c.top >= 24 && c.size > 2500),
    `Seed ${seed} develops a deep, connected cumulonimbus tower`);
  assert.ok(storm.ice > 800 && storm.lowRain > 100 &&
    Math.max(...storm.profile.slice(21, 28)) > Math.max(...storm.profile.slice(11, 17)) * 1.15,
    `Seed ${seed} develops an ice anvil and rain beneath the tower`);

  const cirrus = shape('cirrus');
  assert.ok(cirrus.total > 200 && cirrus.ice === cirrus.total && cirrus.lowRain === 0 &&
    cirrus.components.every(cloud => cloud.base >= 24 && cloud.top - cloud.base <= 4) &&
    Math.max(...cirrus.profile) < sharedGrid[0] * sharedGrid[2] / 3,
    `Seed ${seed} forms thin high ice patches with clear air below`);
}

for (const [name, channel] of [['sunshower', 3], ['snow', 8], ['hail', 9]]) {
  const [, height, depth] = sharedGrid;
  const width = sharedGrid[0];
  for (const seed of [1, 7]) {
    const state = simulate(sharedGrid, seed, cleanParameters(scenarios[name]), 600);
    let lowPrecipitation = 0;
    for (let z = 0; z < depth; z++) for (let y = height - 9; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const value = state[((z * height + y) * width + x) * stride + channel];
        lowPrecipitation += Number(value > .006);
      }
    }
    assert.ok(lowPrecipitation > 100, `${name} develops its precipitation below cloud level for seed ${seed}`);
  }
}

const storm = cleanParameters(scenarios.storm);
const scalarStorm = simulate(packingGrid, 7, storm, 240, undefined, false);
const packedStorm = simulate(packingGrid, 7, storm, 240);
const mismatch = packedStorm.findIndex((value, i) => !Object.is(value, scalarStorm[i]));
assert.equal(mismatch, -1, `Packed and scalar state first differed at index ${mismatch}`);
const rgba = new Uint8Array(wasm.memory.buffer, wasm.weather_rgba(...packingGrid), packedStorm.length / stride * 4);
assert.ok(rgba.every((value, i) => {
  const water = packedStorm[Math.floor(i / 4) * stride + i % 4];
  return Math.abs(value - Math.round(Math.min(1, water) * 255)) <= 1;
}), 'Packed volume upload preserves all four rendered water channels');
const frozenRgba = new Uint8Array(wasm.memory.buffer, wasm.weather_frozen_rgba(...packingGrid), rgba.length);
assert.ok(frozenRgba.every((value, i) => {
  const channel = i % 4;
  const water = channel < 2 ? packedStorm[Math.floor(i / 4) * stride + 8 + channel] : 0;
  return Math.abs(value - Math.round(Math.min(1, water) * 255)) <= 1;
}), 'Packed volume upload preserves falling snow and hail');
const slice = 9;
const projected = new Float32Array(wasm.memory.buffer, wasm.weather_projection(...packingGrid, 1, slice), 32 * 16 * 4);
assert.ok(projected.every((value, i) => value === packedStorm[(slice * 32 * 16 + Math.floor(i / 4)) * stride + i % 4]),
  'Cross-section projection reads the requested packed slice');
const frozenSlice = new Float32Array(wasm.memory.buffer, wasm.weather_frozen_projection(...packingGrid, 1, slice), 32 * 16 * 2);
assert.ok(frozenSlice.every((value, i) => value === packedStorm[(slice * 32 * 16 + Math.floor(i / 2)) * stride + 8 + i % 2]),
  'Cross-section projection reads both falling ice fields');
const satellite = new Float32Array(wasm.memory.buffer, wasm.weather_projection(...packingGrid, 0, 0), 32 * 32 * 4);
assert.ok(satellite.every((value, i) => {
  const x = Math.floor(i / 4) % 32, z = Math.floor(i / (4 * 32)), channel = i % 4;
  let peak = 0;
  for (let y = 0; y < 16; y++) peak = Math.max(peak, packedStorm[((z * 16 + y) * 32 + x) * stride + channel]);
  return value === peak;
}), 'Satellite projection takes the vertical maximum of each packed channel');

console.log('Wasm weather rules, shapes, seed repeatability, and scalar/SIMD parity passed.');
