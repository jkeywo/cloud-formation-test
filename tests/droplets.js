import assert from 'node:assert/strict';
import { dropletConfig, dropletScenarios, dropletWorld, rainMass, stepDroplets } from '../web/droplet-model.js';

const closed = { ...dropletScenarios.rain, supply: 0, updraft: 0, turbulence: 0, nuclei: 0,
  condensation: 0, evaporation: 0, coalescence: 0 };

function tick(state, parameters, time = 0) {
  const next = new Uint32Array(state.length);
  stepDroplets(state, next, dropletConfig(4, 4, time, 1, parameters));
  return next;
}

function water(state) {
  let total = 0;
  for (let i = 0; i < state.length; i += 4) total += state[i] + state[i + 1] + state[i + 2];
  return total;
}

const top = 4, below = 20;
const collision = new Uint32Array(64);
collision[top] = 1000;
collision[below] = 30;
assert.equal(tick(collision, closed)[below], 30, 'Drops stay separate when coalescence is off');
const merged = tick(collision, { ...closed, coalescence: 100 });
assert.equal(merged[top], 0);
assert.equal(merged[below], 1030, 'A colliding drop gains the other drop’s mass');

const phase = new Uint32Array(64);
for (let i = 1; i < phase.length; i += 4) phase[i] = 1180;
phase[20] = 35;
const condensed = tick(phase, { ...closed, condensation: 100 }, 2);
assert.ok(condensed[20] > phase[20] && condensed[21] < phase[21], 'Humid air grows a droplet');
assert.equal(water(condensed), water(phase));
for (let i = 1; i < phase.length; i += 4) phase[i] = 600;
const evaporated = tick(phase, { ...closed, evaporation: 100 }, 2);
assert.equal(evaporated[20], 0, 'Dry air can evaporate the entire droplet');
assert.equal(water(evaporated), water(phase));

const boundary = new Uint32Array(64);
boundary[48] = 150;
const drained = tick(boundary, closed, 2);
assert.equal(drained[50], 150, 'Liquid at the bottom drains');
assert.equal(drained[48], 0);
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
  let rain = 0, belowCloud = 0, suspended = 0;
  for (let i = 0; i < state.length; i += 4) {
    rain += state[i + 2];
    if (state[i] >= rainMass && Math.floor(i / 4 / width) > height * .62) belowCloud++;
    if (state[i] && state[i] < rainMass && state[i + 3] >= 80) suspended++;
  }
  return { rain, belowCloud, suspended };
}
for (const seed of [1, 7]) {
  const wet = run(dropletScenarios.rain, seed, 360).current;
  const dry = run(dropletScenarios.virga, seed, 360).current;
  const cloud = run(dropletScenarios.suspended, seed, 360).current;
  const rain = profile(wet), virga = profile(dry), suspended = profile(cloud);
  assert.ok(rain.belowCloud > 15 && rain.rain > 10000, 'Warm rain produces drops below the cloud and drainage');
  assert.ok(virga.belowCloud > 0 && virga.rain < rain.rain * .01, 'Virga falls and mostly evaporates before draining');
  assert.ok(suspended.suspended > 100 && suspended.rain < rain.rain * .01, 'Small droplets stay aloft');
  const { initial, current } = run({ ...dropletScenarios.rain, supply: 0 }, seed, 240);
  assert.equal(water(current), water(initial), 'A closed water budget includes drainage');
}
assert.deepEqual(run(dropletScenarios.rain, 7, 30).current, run(dropletScenarios.rain, 7, 30).current);
console.log('Droplet phase changes, coalescence, drainage, water budget, and scenarios passed.');
