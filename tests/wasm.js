import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initialWorld, cleanParameters, weatherTick, weatherWorld, scenarios } from '../web/model.js';

const { instance } = await WebAssembly.instantiate(await readFile(process.argv[2]));
const wasm = instance.exports;
function simulate(dimensions, sky, seed, scenario, ticks, change = {}, before) {
  const initial = weatherWorld(dimensions, sky, seed, scenario);
  const p = cleanParameters(sky ? 'section' : 'satellite', { ...scenarios[scenario], ...change });
  function state() {
    return new Float32Array(wasm.memory.buffer, wasm.weather_state(), initial.state.length);
  }
  state().set(initial.state);
  const config = new Float32Array(wasm.memory.buffer, wasm.weather_parameters(), 24);
  const input = new Float32Array(wasm.memory.buffer, wasm.weather_brushes(), 128 * 8);
  for (let i = 0; i < ticks; i++) {
    const brush = before?.(i) ?? [];
    input.set(brush);
    config.set(weatherTick(p, i, dimensions, sky, brush.length / 8));
    wasm.weather_tick();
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
assert.ok(results.stratus.sheet >= 110 && results.stratus.highest < .42, 'Stratus forms a low sheet');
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
const volume = [64, 32, 64];
const initialDeck = simulate(volume, true, 1, 'stratocumulus', 220);
const laterDeck = simulate(volume, true, 1, 'stratocumulus', 440);
let formed = 0, cleared = 0;
for (let i = 0; i < initialDeck.length; i += 8) {
  if (initialDeck[i + 1] < .035 && laterDeck[i + 1] > .065) formed++;
  if (initialDeck[i + 1] > .065 && laterDeck[i + 1] < .035) cleared++;
}
assert.ok(formed > 30 && cleared > 30, 'The shared deck grows and clears in different places over a cycle');
const atmosphere = { moisture: 0, upperMoisture: 0 };
const retained = simulate(dimensions, true, 1, 'storm', 240, { ...atmosphere, drying: 0 });
const exhausted = simulate(dimensions, true, 1, 'storm', 240, { ...atmosphere, drying: .035 });
const totalWater = state => state.reduce((total, value, index) => total + (index % 8 < 4 ? value : 0), 0);
assert.ok(totalWater(exhausted) < totalWater(retained) * .75, 'Dry-air exchange removes water without replenishment');
console.log('Wasm weather rules, scenario shapes, and seed repeatability passed.');
