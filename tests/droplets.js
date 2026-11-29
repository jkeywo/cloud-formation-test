import assert from 'node:assert/strict';
import { dropletAirLayers, dropletConfig, dropletScenarios, dropletStride, dropletWorld,
  rainMass, stepDroplets } from '../web/droplet-model.js';

const closed = { ...dropletScenarios.rain, supply: 0, updraft: 0, turbulence: 0, nuclei: 0,
  condensation: 0, evaporation: 0, coalescence: 0 };

function tick(state, parameters, time = 0) {
  const next = new Uint32Array(state.length);
  stepDroplets(state, next, dropletConfig(4, 4, time, 1, parameters));
  return next;
}

function water(state) {
  let total = 0;
  for (let i = 0; i < state.length; i += dropletStride) {
    total += state[i] + state[i + 1] + state[i + 2] + state[i + 4] + state[i + 5];
  }
  return total;
}

const top = dropletStride, below = 5 * dropletStride;
const collision = new Uint32Array(16 * dropletStride);
collision[top] = 1000;
collision[below] = 30;
assert.equal(tick(collision, closed)[below], 30, 'Drops stay separate when coalescence is off');
const merged = tick(collision, { ...closed, coalescence: 100 });
assert.equal(merged[top], 0);
assert.equal(merged[below], 1030, 'A colliding drop gains the other drop’s mass');

const phase = new Uint32Array(collision.length);
for (let i = 1; i < phase.length; i += dropletStride) phase[i] = 1180;
phase[below] = 35;
const condensed = tick(phase, { ...closed, condensation: 100 }, 2);
assert.ok(condensed[below] > phase[below] && condensed[below + 1] < phase[below + 1], 'Humid air grows a droplet');
assert.equal(water(condensed), water(phase));
for (let i = 1; i < phase.length; i += dropletStride) phase[i] = 600;
const evaporated = tick(phase, { ...closed, evaporation: 100 }, 2);
assert.equal(evaporated[below], 0, 'Dry air can evaporate the entire droplet');
assert.equal(water(evaporated), water(phase));

const winter = { ...closed, temperature: -6 };
const coldLayer = dropletAirLayers(4, winter)[1];
assert.ok(coldLayer.frozen < coldLayer.water, 'Cold air saturates over ice before liquid water');
const cold = new Uint32Array(collision.length);
for (let i = 1; i < cold.length; i += dropletStride) cold[i] = Math.round((coldLayer.frozen + coldLayer.water) / 2);
cold[below + 4] = 50;
const grown = tick(cold, { ...winter, condensation: 100 }, 2);
assert.ok(grown[below + 4] > 50 && grown[below] === 0, 'Ice grows from vapour below liquid saturation');
assert.equal(water(grown), water(cold));
const dryIce = cold.slice();
dryIce[below + 1] = 0;
const sublimed = tick(dryIce, { ...winter, evaporation: 100 }, 2);
assert.ok(sublimed[below + 4] < 50 && sublimed[below + 1] > 0, 'Ice sublimates in dry air');
assert.equal(water(sublimed), water(dryIce));
const melted = tick(cold, closed, 2);
assert.ok(melted[below] > 0 && melted[below + 4] < 50, 'Ice melts in warm air');
assert.equal(water(melted), water(cold));
const coated = cold.slice();
coated[below] = 25;
const frozen = tick(coated, winter, 2);
assert.equal(frozen[below], 0);
assert.equal(frozen[below + 4], 75, 'Ice freezes liquid it carries in cold air');
assert.equal(water(frozen), water(coated));

const boundary = new Uint32Array(collision.length);
const bottom = 12 * dropletStride;
boundary[bottom] = 1000;
const drained = tick(boundary, closed, 2);
assert.equal(drained[bottom + 2], 1000, 'Liquid reaching the ground drains');
assert.equal(drained[bottom], 0);
assert.equal(drained[0], 0, 'Rain does not wrap vertically');

const [width, height] = [96, 60];
function run(parameters, seed, ticks) {
  const initial = dropletWorld(width, height, seed, parameters);
  let current = initial.slice(), next = new Uint32Array(current.length);
  for (let t = 0; t < ticks; t++) {
    stepDroplets(current, next, dropletConfig(width, height, t, seed, parameters));
    [current, next] = [next, current];
  }
  return { initial, current };
}
function profile(state) {
  let rain = 0, snow = 0, belowCloud = 0, suspended = 0, crystals = 0, fog = 0, elevated = 0;
  for (let i = 0; i < state.length; i += dropletStride) {
    const y = Math.floor(i / dropletStride / width);
    rain += state[i + 2];
    snow += state[i + 5];
    if (state[i + 4] && y > height * .76) crystals++;
    if (state[i] >= rainMass && y > height * .62) belowCloud++;
    if (state[i] && state[i] < rainMass && state[i + 3] >= 80) suspended++;
    if (state[i] && y < height * .85) elevated++;
    if (state[i] && state[i] < rainMass && y >= height * .85) fog++;
  }
  return { rain, snow, belowCloud, suspended, crystals, fog, elevated };
}
for (const seed of [1, 7]) {
  const wet = run(dropletScenarios.rain, seed, 360).current;
  const dry = run(dropletScenarios.virga, seed, 360).current;
  const cloud = run(dropletScenarios.suspended, seed, 360).current;
  const rain = profile(wet), virga = profile(dry), suspended = profile(cloud);
  assert.ok(rain.belowCloud > 15 && rain.rain > 10000, 'Warm rain produces drops below the cloud and drainage');
  assert.ok(virga.belowCloud > 0 && virga.rain < rain.rain * .01, 'Virga falls and mostly evaporates before draining');
  assert.ok(suspended.suspended > 100 && suspended.rain < rain.rain * .01, 'Small droplets stay aloft');
  const snowfall = profile(run(dropletScenarios.snow, seed, 360).current);
  assert.ok(snowfall.crystals > 10 && snowfall.snow > 10000 && snowfall.rain === 0,
    'Snowflakes fall below the cloud and reach the ground as ice');
  const mist = run(dropletScenarios.fog, seed, 360);
  const fog = profile(mist.current);
  assert.equal(profile(mist.initial).fog, 0, 'Fog starts with vapour in clear air');
  assert.ok(fog.fog > 80 && fog.elevated === 0 && fog.belowCloud <= 3 && fog.snow === 0,
    'Fog develops and persists as a shallow layer of fine liquid droplets');
  assert.equal(profile(run({ ...dropletScenarios.fog, cooling: 0 }, seed, 360).current).fog, 0,
    'The same moisture stays clear without surface cooling');
  for (const scenario of [dropletScenarios.rain, dropletScenarios.snow, dropletScenarios.fog]) {
    const { initial, current } = run({ ...scenario, supply: 0 }, seed, 240);
    assert.equal(water(current), water(initial), 'A closed water budget includes liquid, ice and drainage');
  }
}
assert.deepEqual(run(dropletScenarios.rain, 7, 30).current, run(dropletScenarios.rain, 7, 30).current);
console.log('Liquid and ice phase changes, collisions, drainage, water budget, and all droplet scenarios passed.');
