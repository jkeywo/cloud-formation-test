import { addSettingInfo } from './setting-info.js';
import { cleanDropletParameters, createDropletCpu, dropletAirLayers, dropletConfig, dropletParameters,
  dropletScenarios, dropletSizes, dropletStride, dropletWorld, rainMass } from './droplet-model.js';

const element = name => document.getElementById('droplets-' + name);
const storageKey = 'cloud-formation-test.droplets.v1';
const validSeed = seed => Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;
let saved;
try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
const settings = {
  backend: saved?.backend === 'cpu' ? 'cpu' : 'gpu',
  width: dropletSizes.has(saved?.width) ? saved.width : 96,
  seed: validSeed(saved?.seed) ? saved.seed : 1,
  vapour: saved?.vapour === true,
  parameters: cleanDropletParameters(saved?.parameters),
};
function save() {
  try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch {}
}

let backend, gpu, simulation, state, tick, busy, ready;
let paused = false;
let lastStep = -Infinity;
const canvas = element('canvas');
const context = canvas.getContext('2d');
const humidityLayer = document.createElement('canvas');
const humidityContext = humidityLayer.getContext('2d');
const width = () => settings.width;
const height = () => dropletSizes.get(width());
const visible = () => document.body.dataset.simulation === 'droplets';
const count = new Intl.NumberFormat();
const crystalAxes = [[0, 1], [.866, .5], [.866, -.5]];

function sync() {
  element('pause').textContent = paused ? 'Resume' : 'Pause';
  element('pause').disabled = !ready;
  element('restart').disabled = !ready;
  element('load').disabled = !ready;
  element('step').disabled = !ready || !paused || Boolean(busy);
  element('liquid').setAttribute('aria-pressed', !settings.vapour);
  element('vapour').setAttribute('aria-pressed', settings.vapour);
}

function reset() {
  tick = 0;
  busy = undefined;
  state = dropletWorld(width(), height(), settings.seed, settings.parameters);
  if (ready) replaceSimulation();
  draw();
  sync();
}

function replaceSimulation() {
  simulation?.destroy();
  simulation = backend === 'gpu' ? gpu.world(state, width(), height()) : createDropletCpu(state);
}

async function selectBackend(mode, fallbackReason) {
  const control = element('backend');
  control.disabled = true;
  ready = false;
  control.value = mode;
  sync();
  element('status').textContent = mode === 'gpu' ? 'Starting WebGPU…' : '';
  try {
    if (mode === 'gpu' && !gpu) {
      const { initDropletGpu } = await import('./droplet-gpu.js');
      gpu = await initDropletGpu(engine => {
        if (gpu !== engine) return;
        gpu = undefined;
        if (ready && backend === 'gpu') selectBackend('cpu', 'The WebGPU device was lost.');
      });
    }
    backend = mode;
    busy = undefined;
    replaceSimulation();
    ready = true;
    element('status').textContent = fallbackReason ? fallbackReason + ' Using CPU.' : '';
  } catch (error) {
    if (mode === 'gpu') return selectBackend('cpu', error.message);
    element('status').textContent = error.message;
  }
  control.disabled = false;
  sync();
  draw();
}

async function advance() {
  const current = simulation;
  if (!ready || busy) return;
  busy = current;
  if (paused) sync();
  try {
    const next = await current.step(dropletConfig(width(), height(), tick, settings.seed, settings.parameters));
    if (current !== simulation || !ready) return;
    state = next;
    tick++;
    draw();
  } catch (error) {
    if (current === simulation && ready && backend === 'gpu') selectBackend('cpu', error.message);
  } finally {
    if (busy === current) {
      busy = undefined;
      if (paused) sync();
    }
  }
}

function animate(time) {
  requestAnimationFrame(animate);
  if (!visible() || document.hidden || paused || !ready || busy || time - lastStep < 32) return;
  lastStep = time;
  advance();
}

function draw() {
  if (!visible() || !state) return;
  const columns = width(), rows = height();
  const scale = Math.min(devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(canvas.clientWidth * scale));
  const h = Math.max(1, Math.round(canvas.clientHeight * scale));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const dx = w / columns, dy = h / rows;

  const background = context.createLinearGradient(0, 0, 0, h);
  background.addColorStop(0, '#102c4a');
  background.addColorStop(.44, '#173a59');
  background.addColorStop(1, '#0a1526');
  context.fillStyle = background;
  context.fillRect(0, 0, w, h);

  if (humidityLayer.width !== columns) humidityLayer.width = columns;
  if (humidityLayer.height !== rows) humidityLayer.height = rows;
  const haze = humidityContext.createImageData(columns, rows);
  if (settings.vapour) {
    const pixels = humidityContext.createImageData(columns, rows);
    const layers = dropletAirLayers(rows, settings.parameters);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const i = y * columns + x;
        const offset = i * 4;
        const humidity = state[i * dropletStride + 1] / layers[y].water;
        pixels.data[offset] = humidity >= 1 ? 67 : 37;
        pixels.data[offset + 1] = humidity >= 1 ? 212 : 137;
        pixels.data[offset + 2] = humidity >= 1 ? 176 : 190;
        pixels.data[offset + 3] = Math.max(3, Math.min(145, (humidity - .42) * 172));
      }
    }
    humidityContext.putImageData(pixels, 0, 0);
    context.drawImage(humidityLayer, 0, 0, w, h);
  }

  let liquid = 0, crystals = 0, rain = 0, snow = 0;
  const droplets = new Path2D(), falling = new Path2D(), streaks = new Path2D(), snowflakes = new Path2D();
  for (let i = 0; i < state.length / dropletStride; i++) {
    const offset = i * dropletStride;
    const mass = state[offset], frozen = state[offset + 4];
    rain += state[offset + 2];
    snow += state[offset + 5];
    if (!mass && !frozen) continue;
    const x = (i % columns + .5) * dx, y = (Math.floor(i / columns) + .5) * dy;
    if (mass) {
      liquid++;
      const radius = scale * Math.min(4.6, .65 + Math.cbrt(mass) * .39);
      const path = mass >= rainMass ? falling : droplets;
      path.moveTo(x + radius, y);
      path.arc(x, y, radius, 0, 2 * Math.PI);
      if (mass >= rainMass) {
        streaks.moveTo(x, y - radius * 4);
        streaks.lineTo(x, y);
      } else {
        const pixel = i * 4;
        haze.data[pixel] = 188;
        haze.data[pixel + 1] = 219;
        haze.data[pixel + 2] = 231;
        haze.data[pixel + 3] = Math.min(192, 28 + 4 * mass);
      }
    }
    if (frozen) {
      crystals++;
      const radius = scale * Math.min(7, .85 + Math.cbrt(frozen) * .76);
      for (const [ax, ay] of crystalAxes) {
        snowflakes.moveTo(x - ax * radius, y - ay * radius);
        snowflakes.lineTo(x + ax * radius, y + ay * radius);
      }
    }
  }
  humidityContext.putImageData(haze, 0, 0);
  context.filter = `blur(${Math.max(dx, dy) * 1.2}px)`;
  context.drawImage(humidityLayer, 0, 0, w, h);
  context.filter = 'none';
  context.strokeStyle = '#72d4ff57';
  context.lineWidth = scale * 1.4;
  context.stroke(streaks);
  context.fillStyle = '#edf7ffdc';
  context.fill(droplets);
  context.fillStyle = '#71ddff';
  context.fill(falling);
  context.strokeStyle = '#dce7ff';
  context.lineWidth = scale * 1.1;
  context.stroke(snowflakes);
  context.fillStyle = '#9ac3db55';
  context.fillRect(0, h - 2 * scale, w, 2 * scale);
  element('count').textContent = count.format(liquid);
  element('crystals').textContent = count.format(crystals);
  element('rain').textContent = count.format(rain);
  element('snow').textContent = count.format(snow);
  element('tick').textContent = count.format(tick);
}

for (const label of document.querySelectorAll('[data-droplet-info]')) addSettingInfo(label, label.htmlFor);
element('size').replaceChildren(...Array.from(dropletSizes, ([w, h]) => new Option(`${w} × ${h}`, w)));
element('size').value = width();
element('seed').value = settings.seed;
for (const [name, scenario] of Object.entries(dropletScenarios)) element('scenario').add(new Option(scenario.title, name));
const sliders = new Map();
for (const [title, names] of [
  ['Cloud environment', ['humidity', 'subcloud', 'temperature', 'cooling', 'updraft', 'turbulence', 'supply']],
  ['Droplet processes', ['nuclei', 'condensation', 'evaporation', 'coalescence']],
]) {
  const group = document.createElement('section');
  group.className = 'control-group';
  const heading = document.createElement('h2');
  heading.textContent = title;
  group.append(heading);
  for (const name of names) {
    const [caption, min, max, unit = '%'] = dropletParameters[name];
    const id = 'droplets-' + name;
    const slider = document.createElement('div');
    slider.className = 'slider';
    const titleRow = document.createElement('div');
    titleRow.className = 'setting-title';
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = caption;
    titleRow.append(label);
    addSettingInfo(label, id);
    const output = document.createElement('output');
    output.htmlFor = id;
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', id, min, max, value: settings.parameters[name] });
    function show() {
      input.value = settings.parameters[name];
      output.textContent = `${input.value}${unit}`;
      input.setAttribute('aria-valuetext', output.textContent);
    }
    sliders.set(name, show);
    input.addEventListener('input', () => {
      settings.parameters[name] = input.valueAsNumber;
      show();
      save();
    });
    show();
    slider.append(titleRow, output, input);
    group.append(slider);
  }
  element('controls').append(group);
}

element('backend').onchange = event => {
  settings.backend = event.target.value;
  save();
  selectBackend(settings.backend);
};
element('size').onchange = event => {
  settings.width = Number(event.target.value);
  save();
  reset();
};
element('seed').onchange = event => {
  if (validSeed(event.target.valueAsNumber)) {
    settings.seed = event.target.valueAsNumber;
    save();
    reset();
  }
  event.target.value = settings.seed;
};
element('load').onclick = () => {
  settings.parameters = cleanDropletParameters(dropletScenarios[element('scenario').value]);
  for (const show of sliders.values()) show();
  save();
  reset();
};
element('pause').onclick = () => { paused = !paused; sync(); };
element('step').onclick = () => { if (paused) advance(); };
element('restart').onclick = reset;
for (const [name, vapour] of [['liquid', false], ['vapour', true]]) element(name).onclick = () => {
  settings.vapour = vapour;
  save();
  sync();
  draw();
};

new ResizeObserver(draw).observe(element('viewport'));
window.dropletFormationTest = {
  snapshot: () => ({ backend, tick, paused, ready, width: width(), height: height(), state: state.slice(),
    parameters: { ...settings.parameters } }),
};
reset();
await selectBackend(settings.backend);
requestAnimationFrame(animate);
