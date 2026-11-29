import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initialWorld, cleanParameters, independentVolumeSettings, scenarioParameters, weatherParameterCount,
  weatherTick, weatherWorld, scenarios } from '../web/model.js';

const { instance } = await WebAssembly.instantiate(await readFile(process.argv[2]));
const wasm = instance.exports;
function simulate(dimensions, sky, seed, scenario, ticks, change = {}, before, after, wrapped = false, packed = wrapped) {
  const recipe = scenario ? scenarioParameters(scenario, dimensions[2] > 1, wrapped) : {};
  const view = sky ? 'section' : 'satellite';
  const mode = dimensions[2] > 1 ? (wrapped ? 'wrapped' : 'edges') : undefined;
  const defaults = cleanParameters(view, recipe, mode);
  const p = cleanParameters(view, { ...defaults, ...change }, mode);
  const initial = weatherWorld(dimensions, sky, seed, scenario, wrapped, p);
  function state() {
    return new Float32Array(wasm.memory.buffer, wasm.weather_state(), initial.state.length);
  }
  const upload = wasm.weather_upload_state(initial.state.length / 8);
  assert.ok(upload);
  new Float32Array(wasm.memory.buffer, upload, initial.state.length).set(initial.state);
  if (packed) wasm.weather_prepare_wrapped(...dimensions);
  const config = new Float32Array(wasm.memory.buffer, wasm.weather_parameters(), weatherParameterCount);
  const input = new Float32Array(wasm.memory.buffer, wasm.weather_brushes(), 128 * 8);
  for (let i = 0; i < ticks; i++) {
    const brush = before?.(i) ?? [];
    input.set(brush);
    config.set(weatherTick(p, i, dimensions, sky, brush.length / 8, seed, wrapped));
    wasm.weather_tick();
    if (after) after(i + 1, state);
  }
  return state().slice();
}

const dimensions = [128, 128, 1];
const base = simulate(dimensions, false, 1, '', 120);
assert.deepEqual(base, simulate(dimensions, false, 1, '', 120));
assert.notDeepEqual(base, simulate(dimensions, false, 2, '', 120));
assert.notDeepEqual(base, new Float32Array(base.length));
assert.ok(base.every(value => Number.isFinite(value) && value >= 0 && value <= 1));
assert.ok(initialWorld(64, 'satellite', 1).forcing.some(value => value > .5));

function metrics(state, [width, height]) {
  let coverage = 0, low = 0, high = 0, ice = 0, rain = 0, highest = 0, lowest = 1;
  const columns = new Set();
  const layerCoverage = new Uint32Array(height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const altitude = 1 - y / (height - 1);
    const i = (y * width + x) * 8;
    rain += state[i + 3];
    ice += state[i + 2];
    if (state[i + 1] + state[i + 2] < .055) continue;
    coverage++;
    columns.add(x);
    layerCoverage[y]++;
    highest = Math.max(highest, altitude);
    lowest = Math.min(lowest, altitude);
    if (altitude < .4) low++;
    if (altitude > .65) high++;
  }
  return { coverage, low, high, ice, rain, highest, lowest, columns: columns.size, sheet: Math.max(...layerCoverage) };
}
const results = Object.fromEntries(Object.keys(scenarios).map(scenario => {
  const state = simulate(dimensions, true, 1, scenario, 360);
  assert.ok(state.every(value => Number.isFinite(value) && value >= 0 && value <= 1));
  return [scenario, metrics(state, dimensions)];
}));
if (process.env.WEATHER_METRICS) console.log(results);
assert.ok(results.stratus.sheet >= 110 && results.stratus.lowest > .19 && results.stratus.highest < .44,
  'Stratus forms an elevated sheet above a clear surface layer');
assert.ok(results.stratocumulus.sheet < results.stratus.sheet * .87 && results.stratocumulus.low > 30,
  'Stratocumulus forms a broken deck');
assert.ok(results.cumulus.sheet < 100 && results.cumulus.highest > .35 && results.cumulus.lowest > .14 &&
  results.cumulus.coverage > 20,
  'Cumulus rises in separated puffs');
assert.ok(results.storm.highest > .7 && results.storm.low > 10 && results.storm.ice > 1 && results.storm.rain > 1,
  'Storm grows through the column and produces ice and rain');
assert.ok(results.cirrus.high > 20 && results.cirrus.low === 0 && results.cirrus.ice > 5, 'Cirrus forms aloft from ice');
const capped = metrics(simulate(dimensions, true, 1, 'storm', 360, { cap: .38 }), dimensions);
assert.ok(capped.highest < results.storm.highest - .15, 'A lower cap limits storm height');
const dry = simulate(dimensions, true, 1, 'stratus', 360, {},
  tick => tick >= 335 ? [.5, .77, .5, .16, .2, .65, 1, 0] : []);
assert.ok(metrics(dry, dimensions).coverage < results.stratus.coverage * .95, 'Dry air erodes a deck locally');
const stillAir = { moisture: 0, lift: 0, stability: 1, windSpeed: 0,
  mixing: 0, condensation: 0, evaporation: 0 };
const blobs = tick => tick ? [] : [
  .35, .18, .5, .055, .10, .5, 0, 0,
  .35, .72, .5, .055, .10, .5, 0, 0,
];
function centreOfPaint(shear, row) {
  const control = simulate(dimensions, true, 1, '', 100, { ...stillAir, shear });
  const painted = simulate(dimensions, true, 1, '', 100, { ...stillAir, shear }, blobs);
  let mass = 0, moment = 0;
  for (let x = 0; x < dimensions[0]; x++) {
    const i = (row * dimensions[0] + x) * 8;
    const excess = Math.max(0, painted[i] - control[i]);
    mass += excess;
    moment += x * excess;
  }
  return moment / mass;
}
const upperShift = centreOfPaint(1.2, 23) - centreOfPaint(0, 23);
const lowerShift = centreOfPaint(1.2, 92) - centreOfPaint(0, 92);
assert.ok(upperShift > lowerShift + 10, 'Shear moves upper moisture downstream faster');
const volume = [16, 16, 16];
const readCell = (state, x, y, z, field) => state[((z * 16 + y) * 16 + x) * 8 + field];
const calm = { windSpeed: 0, moisture: 0, upperMoisture: 0, lift: 0, drying: 0 };
const edgePulse = tick => tick < 12 ? [0, .53, .53, .20, .25, .12, 2, 0,
  0, .53, .53, .20, .25, .14, 0, 0] : [];
const baseline = simulate(volume, true, 1, '', 1, calm);
const disturbed = simulate(volume, true, 1, '', 1, calm, edgePulse);
assert.ok(readCell(disturbed, 0, 8, 8, 0) > readCell(baseline, 0, 8, 8, 0) + .10);
assert.equal(readCell(disturbed, 1, 8, 8, 0), readCell(baseline, 1, 8, 8, 0));
assert.equal(readCell(disturbed, 15, 8, 8, 0), readCell(baseline, 15, 8, 8, 0));
const progressed = simulate(volume, true, 1, '', 20, calm, edgePulse);
assert.ok(readCell(progressed, 2, 8, 8, 6) > .51, 'A pressure front generates inward wind behind the boundary');
assert.ok(readCell(progressed, 2, 8, 8, 0) > readCell(baseline, 2, 8, 8, 0) + .02,
  'The current carries boundary moisture into the atmosphere');
const sunny = { ...calm, lift: 3 };
const firstHeat = simulate(volume, true, 1, '', 1, sunny);
assert.ok(readCell(firstHeat, 8, 15, 8, 4) > 0 && readCell(firstHeat, 8, 14, 8, 4) === 0,
  'Solar heat enters at the ground');
const rising = simulate(volume, true, 1, '', 100, sunny);
assert.ok(readCell(rising, 8, 12, 8, 4) > .01, 'Buoyancy carries solar heat upwards');
const sharedGrid = [64, 32, 64];
for (const wrapped of [true, false]) {
  const recipes = Object.keys(scenarios).map(name => scenarioParameters(name, true, wrapped));
  assert.ok(recipes.every(recipe => independentVolumeSettings.every(key => !Object.hasOwn(recipe, key))),
    'Volume presets describe environmental conditions independently of the shared model and renderer settings');
  const profile = cleanParameters('section', scenarioParameters('stratocumulus', true, wrapped), wrapped ? 'wrapped' : 'edges');
  const grid = [8, 8, 8];
  const named = weatherWorld(grid, true, 7, 'stratocumulus', wrapped, profile).state;
  const manual = weatherWorld(grid, true, 7, '', wrapped, profile).state;
  assert.deepEqual(named, manual, 'Matching atmospheric controls create the same state with or without a preset');
  assert.ok(!named.some((value, i) => i % 8 > 0 && i % 8 < 5 && value !== 0),
    'The profile begins as clear air with no prescribed cloud, rain, or thermal anomaly');
}

function cloudShape(state, [w, h, d]) {
  const plane = w * h;
  const cloudy = new Uint8Array(plane * d);
  const profile = new Uint32Array(h);
  let ice = 0, lowRain = 0;
  for (let cell = 0; cell < cloudy.length; cell++) {
    const altitude = h - 1 - Math.floor(cell / w) % h;
    const offset = cell * 8;
    if (altitude <= 8 && state[offset + 3] >= .035) lowRain++;
    if (state[offset + 1] + state[offset + 2] < .035) continue;
    cloudy[cell] = 1;
    profile[altitude]++;
    if (state[offset + 2] > state[offset + 1]) ice++;
  }
  const visited = new Uint8Array(cloudy.length);
  const components = [];
  let total = 0, nearEdge = 0, puffs = 0;
  for (let i = 0; i < cloudy.length; i++) {
    if (!cloudy[i] || visited[i]) continue;
    const queue = [i];
    visited[i] = 1;
    let margin = w, base = h, top = 0;
    let minX = w, maxX = 0, minZ = d, maxZ = 0;
    for (let j = 0; j < queue.length; j++) {
      const cell = queue[j], x = cell % w, y = Math.floor(cell / w) % h, z = Math.floor(cell / plane);
      const edge = Math.min(x, w - 1 - x, z, d - 1 - z);
      total++;
      if (edge < 4) nearEdge++;
      margin = Math.min(margin, edge);
      base = Math.min(base, h - 1 - y);
      top = Math.max(top, h - 1 - y);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
      for (const neighbour of [
        x > 0 ? cell - 1 : -1, x < w - 1 ? cell + 1 : -1,
        y > 0 ? cell - w : -1, y < h - 1 ? cell + w : -1,
        z > 0 ? cell - plane : -1, z < d - 1 ? cell + plane : -1,
      ]) {
        if (!cloudy[neighbour] || visited[neighbour]) continue;
        visited[neighbour] = 1;
        queue.push(neighbour);
      }
    }
    const height = top - base + 1;
    const width = Math.max(maxX - minX + 1, maxZ - minZ + 1);
    const breadth = Math.min(maxX - minX + 1, maxZ - minZ + 1);
    components.push({ size: queue.length, base, top, width, breadth, margin });
    if (queue.length >= 100 && margin >= 3 && base >= 5 && height >= 5 && width <= 3 * height) puffs++;
  }
  return { cloudy, total, nearEdge, puffs, profile, components, ice, lowRain };
}

for (const seed of [1, 7, 42]) {
  const shapes = [];
  simulate(sharedGrid, true, seed, 'cumulus', 600, {}, undefined, (tick, state) => {
    if (tick === 360 || tick === 600) shapes.push(cloudShape(state(), sharedGrid));
  });
  for (const { total, nearEdge, puffs } of shapes) {
    assert.ok(puffs >= 2, `Seed ${seed} should have at least two separate, elevated 3D puffs, got ${puffs}`);
    assert.ok(nearEdge / total < .15, `Seed ${seed} must grow inland clouds rather than an inlet bank`);
  }
  const [earlier, later] = shapes;
  let formed = 0, cleared = 0;
  for (let i = 0; i < earlier.cloudy.length; i++) {
    if (later.cloudy[i] && !earlier.cloudy[i]) formed++;
    if (earlier.cloudy[i] && !later.cloudy[i]) cleared++;
  }
  assert.ok(formed > later.total * .15 && cleared > earlier.total * .15,
    `Seed ${seed} should develop and clear cloud over time`);
}
const uniformHeating = cloudShape(simulate(sharedGrid, true, 1, 'cumulus', 360, {
  thermalVariation: 0,
}), sharedGrid);
assert.equal(uniformHeating.puffs, 0, 'Uniform surface heating does not produce the detached thermal puffs');
for (const seed of [1, 7]) {
  const shape = name => cloudShape(simulate(sharedGrid, true, seed, name, 600), sharedGrid);
  const stratus = shape('stratus');
  const sheet = stratus.components.find(component => component.size > stratus.total * .9);
  assert.ok(sheet && sheet.base >= 9 && sheet.top <= 14 && sheet.top - sheet.base <= 4 &&
    sheet.width >= 48 && Math.max(...stratus.profile) > 1250, `Seed ${seed} should form a broad, raised stratus sheet`);

  const stratocumulus = shape('stratocumulus');
  const lowCells = stratocumulus.components.filter(c => c.size >= 70 && c.top <= 14 && c.width >= 8);
  assert.ok(lowCells.length >= 2 && Math.max(...stratocumulus.profile) < Math.max(...stratus.profile) * .7,
    `Seed ${seed} should form multiple low stratocumulus cells with clear gaps`);

  const storm = shape('storm');
  assert.ok(storm.components.some(c => c.base <= 6 && c.top >= 24 && c.size > 2500),
    `Seed ${seed} should develop a deep, connected cumulonimbus tower`);
  assert.ok(storm.ice > 800 && storm.lowRain > 500 &&
    Math.max(...storm.profile.slice(21, 28)) > Math.max(...storm.profile.slice(11, 17)) * 1.2,
    `Seed ${seed} should develop a spreading ice anvil and rain below the tower`);

  const cirrus = shape('cirrus');
  assert.ok(cirrus.total > 250 && cirrus.ice > cirrus.total * .95 && cirrus.lowRain === 0 &&
    cirrus.components.every(c => c.base >= 24 && c.top - c.base <= 4) &&
    cirrus.components.some(c => c.width >= 20 && c.width >= c.breadth * 1.5),
    `Seed ${seed} should produce thin, elongated high ice streaks`);
}
const coarseCirrus = cloudShape(simulate([32, 16, 32], true, 1, 'cirrus', 360), [32, 16, 32]);
assert.ok(coarseCirrus.ice > 20, 'The thin cirrus inlet still resolves at the lowest grid resolution');

for (const seed of [1, 7]) {
  simulate(sharedGrid, true, seed, 'stratus', 600, {}, undefined, (tick, state) => {
    if (tick !== 600) return;
    const shape = cloudShape(state(), sharedGrid);
    const sheet = shape.components.find(component => component.size >= shape.total * .95);
    assert.ok(sheet && sheet.base >= 6 && sheet.top <= 15 && sheet.top - sheet.base <= 6 &&
      shape.profile.slice(0, 6).every(count => count === 0) && Math.max(...shape.profile) > 3400,
      `Wrapped Stratus needs a raised, continuous deck with clear air below it at seed ${seed}, tick ${tick}`);
  }, true);

  const stratocumulus = simulate(sharedGrid, true, seed, 'stratocumulus', 600, {}, undefined, undefined, true);
  const deck = cloudShape(stratocumulus, sharedGrid);
  assert.ok(deck.profile.slice(0, 6).every(count => count === 0) && Math.max(...deck.profile) < 1400 &&
    deck.components.filter(cloud => cloud.size > 150 && cloud.top <= 13).length >= 2,
    `Seed ${seed} should form a broken, elevated stratocumulus deck`);
  let cooling = 0;
  for (let i = 0; i < stratocumulus.length; i += 8) {
    if (stratocumulus[i + 1] > .035 && stratocumulus[i + 4] < -.04) cooling++;
  }
  assert.ok(cooling > 500, `Seed ${seed} should develop cold liquid-cloud regions from the shared physics`);

  const cirrus = cloudShape(simulate(sharedGrid, true, seed, 'cirrus', 600, {}, undefined, undefined, true), sharedGrid);
  assert.ok(cirrus.total > 200 && cirrus.ice === cirrus.total && cirrus.lowRain === 0 &&
    cirrus.components.every(cloud => cloud.base >= 24 && cloud.top - cloud.base <= 4),
    `Seed ${seed} should sustain a high, thin ice layer with clear lower air`);
}

let firstCumulusTop = -1;
const wrappedCumulus = simulate(sharedGrid, true, 1, 'cumulus', 360, {}, undefined, (tick, snapshot) => {
  if (tick % 12 !== 0) return;
  const state = snapshot();
  const profile = new Uint32Array(sharedGrid[1]);
  for (let cell = 0; cell < state.length / 8; cell++) {
    const altitude = sharedGrid[1] - 1 - Math.floor(cell / sharedGrid[0]) % sharedGrid[1];
    const offset = cell * 8;
    if (state[offset + 1] + state[offset + 2] >= .015) profile[altitude]++;
  }
  const base = profile.findIndex(count => count > 0);
  assert.ok(base < 0 || base >= 6, `Wrapped Cumulus should keep the surface clear at tick ${tick}`);
  const top = profile.findLastIndex(count => count > 0);
  if (firstCumulusTop < 0 && base >= 0) {
    firstCumulusTop = top;
    assert.ok(top - base <= 3 && tick <= 120, 'The first visible Cumulus forms as a shallow, elevated patch');
  }
  if (tick === 360) assert.ok(firstCumulusTop >= 6 && top > firstCumulusTop + 4,
    'Cumulus develops higher in the atmosphere after first appearing aloft');
}, true);
let interiorCloud = 0;
const quadrants = new Set();
for (let cell = 0; cell < wrappedCumulus.length / 8; cell++) {
  const x = cell % 64;
  const altitude = 31 - Math.floor(cell / 64) % 32;
  const z = Math.floor(cell / (64 * 32));
  if (altitude < 6 || Math.min(x, 63 - x, z, 63 - z) < 8 || wrappedCumulus[cell * 8 + 1] < .035) continue;
  interiorCloud++;
  quadrants.add(Number(x >= 32) + 2 * Number(z >= 32));
}
assert.ok(interiorCloud > 200 && quadrants.size === 4, 'Ground evaporation can form elevated clouds throughout the wrapped world');
const wrappedStorm = cloudShape(simulate(sharedGrid, true, 1, 'storm', 600, {}, undefined, undefined, true), sharedGrid);
assert.ok(wrappedStorm.ice > 500 && wrappedStorm.lowRain > 10,
  'The wrapped storm produces ice aloft and liquid precipitation lower down');

const packingGrid = [32, 16, 32];
const scalarStorm = simulate(packingGrid, true, 7, 'storm', 240, {}, undefined, undefined, true, false);
const packedStorm = simulate(packingGrid, true, 7, 'storm', 240, {}, undefined, undefined, true);
assert.deepEqual(packedStorm, scalarStorm, 'The packed stencil preserves all wrapped state fields');
const rgba = new Uint8Array(wasm.memory.buffer, wasm.weather_rgba(...packingGrid), packedStorm.length / 2);
assert.ok(rgba.every((value, i) => {
  const water = packedStorm[Math.floor(i / 4) * 8 + i % 4];
  return Math.abs(value - Math.round(Math.min(1, water) * 255)) <= 1;
}), 'Packed volume upload preserves all four rendered water channels');
const slice = 9;
const projected = new Float32Array(wasm.memory.buffer, wasm.weather_projection(...packingGrid, 1, slice), 32 * 16 * 4);
assert.ok(projected.every((value, i) => value === packedStorm[(slice * 32 * 16 + Math.floor(i / 4)) * 8 + i % 4]),
  'Cross-section projection reads the requested packed slice');
const satellite = new Float32Array(wasm.memory.buffer, wasm.weather_projection(...packingGrid, 0, 0), 32 * 32 * 4);
assert.ok(satellite.every((value, i) => {
  const x = Math.floor(i / 4) % 32, z = Math.floor(i / (4 * 32)), channel = i % 4;
  let peak = 0;
  for (let y = 0; y < 16; y++) peak = Math.max(peak, packedStorm[((z * 16 + y) * 32 + x) * 8 + channel]);
  return value === peak;
}), 'Satellite projection takes the vertical maximum of each packed channel');

const atmosphere = { moisture: 0, upperMoisture: 0 };
const retained = simulate(dimensions, true, 1, 'storm', 240, { ...atmosphere, drying: 0 });
const exhausted = simulate(dimensions, true, 1, 'storm', 240, { ...atmosphere, drying: .035 });
const totalWater = state => state.reduce((total, value, index) => total + (index % 8 < 4 ? value : 0), 0);
assert.ok(totalWater(exhausted) < totalWater(retained) * .75, 'Dry-air exchange removes water without replenishment');
console.log('Wasm weather rules, scenario shapes, and seed repeatability passed.');
