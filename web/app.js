import { cleanParameters, parameters, scenarioParameters, scenarios, views, weatherTick, weatherWorld } from './model.js';
import { cpuRenderer, loadCpu } from './cpu.js';
import { brushBatch, cleanBrush, setUpBrush } from './brush.js';
import { orbitCamera } from './orbit.js';

const element = id => document.getElementById(id);
const key = 'cloud-formation-test.settings.v1';
const sizes = [256, 512, 1024];
const volume = new URLSearchParams(location.search).get('volume') !== '0';
const displayViews = volume ? ['orbit', ...views] : views;
const volumeSizes = [32, 64, 128];
const stepTime = 1000 / 60;
const colours = ['#87e0d4', '#88b9fa', '#b6a3f0', '#e6a4cc', '#efbb83', '#cbdc87'];
const validSeed = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

function loadSettings() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(key)); } catch {}
  return {
    view: volume ? (displayViews.includes(raw?.volumeView) ? raw.volumeView : 'orbit')
      : (views.includes(raw?.view) ? raw.view : 'satellite'),
    backend: raw?.backend === 'gpu' ? 'gpu' : 'cpu',
    size: sizes.includes(raw?.size) ? raw.size : 512,
    volumeSize: volumeSizes.includes(raw?.volumeSize) ? raw.volumeSize : 64,
    worldMode: raw?.worldMode === 'edges' ? 'edges' : 'wrapped',
    seed: validSeed(raw?.seed) ? raw.seed : 1,
    field: raw?.field === 'vapour' ? 'vapour' : 'cloud',
    slot: Number.isInteger(raw?.slot) && raw.slot >= 0 && raw.slot < 6 ? raw.slot : 0,
    slots: colours.map((_, index) => {
      const old = raw?.slots?.[index];
      return {
        ...Object.fromEntries(views.map(view => [view, cleanParameters(view, old?.[view])])),
        wrapped: cleanParameters('section', old?.wrapped ?? scenarioParameters(
          Object.hasOwn(scenarios, old?.scenario) ? old.scenario : 'cumulus', true, true)),
        brush: cleanBrush(old?.brush),
        scenario: Object.hasOwn(scenarios, old?.scenario) ? old.scenario : '',
      };
    }),
  };
}

const settings = loadSettings();
const slot = () => settings.slots[settings.slot];
const activeView = () => volume ? 'section' : settings.view;
const wrapped = () => volume && settings.worldMode === 'wrapped';
const presetKey = () => wrapped() ? 'wrapped' : activeView();
const preset = () => slot()[presetKey()];
function save() {
  let existing;
  try { existing = JSON.parse(localStorage.getItem(key)); } catch {}
  try {
    localStorage.setItem(key, JSON.stringify({ ...settings,
      view: volume ? existing?.view : settings.view, volumeView: volume ? settings.view : existing?.volumeView }));
  } catch {}
}

const cpuWorlds = new Map();
const gpuWorlds = new Map();
const canvas = { cpu: element('cpu'), gpu: element('gpu') };
let wasm, renderCpu, gpu, attachedCpu;
let backend = 'cpu';
let selection = 0;
let ready = false;
let paused = false;
let pendingSteps = 0;
let dirty = true;
let lastTime;
let debt = 0;
let benchmark;
let metricStart = performance.now();
let frameCount = 0;
let tickCount = 0;
const tools = setUpBrush({
  current: world, preference: () => slot().brush, save, view: () => settings.view,
  volume, wrapped, ready: () => ready, paused: () => paused,
  invalidate: () => {
    element('view-label').textContent = tools.description();
    dirty = true;
  },
});
const camera = orbitCamera(canvas, () => ready && settings.view === 'orbit', () => { dirty = true; });

function cpuState(current) {
  return new Float32Array(wasm.memory.buffer, wasm.weather_state(), current.state.length);
}

function world() {
  const worlds = backend === 'gpu' ? gpuWorlds : cpuWorlds;
  const key = activeView();
  let current = worlds.get(key);
  if (!current) {
    const { volumeSize, size } = settings;
    const dimensions = volume ? [volumeSize, volumeSize / 2, volumeSize] : [size, size, 1];
    const initial = weatherWorld(dimensions, key === 'section', settings.seed, slot().scenario, wrapped());
    current = backend === 'gpu'
      ? { tick: 0, dimensions, gpu: gpu.world(initial) }
      : { tick: 0, ...initial };
    current.strokes = [];
    current.pins = [];
    worlds.set(key, current);
  }
  if (backend === 'cpu' && attachedCpu !== current) {
    if (attachedCpu) attachedCpu.state.set(cpuState(attachedCpu));
    cpuState(current).set(current.state);
    attachedCpu = current;
  }
  return current;
}

function sync() {
  element('orbit').hidden = !volume;
  for (const view of displayViews) element(view).setAttribute('aria-pressed', view === settings.view);
  for (const mode of Object.keys(canvas)) {
    canvas[mode].hidden = mode !== backend;
    canvas[mode].classList.toggle('orbit-camera', settings.view === 'orbit');
  }
  for (const button of element('slots').children) {
    button.setAttribute('aria-pressed', Number(button.dataset.slot) === settings.slot);
  }
  element('backend').value = settings.backend;
  element('world-label').hidden = !volume;
  element('world-mode').value = settings.worldMode;
  element('size').value = volume ? settings.volumeSize : settings.size;
  element('seed').value = settings.seed;
  element('field').value = settings.field;
  element('dimensions').textContent = volume
    ? `${settings.volumeSize} × ${settings.volumeSize} × ${settings.volumeSize / 2}`
    : `${settings.size} × ${settings.size}`;
  element('view-label').textContent = tools.description();
  const vapour = settings.field === 'vapour';
  element('legend').dataset.vapour = vapour;
  element('legend-min').textContent = vapour ? 'Dry' : 'Clear';
  element('legend-max').textContent = vapour ? 'Humid' : 'Dense';
  element('pause').textContent = paused ? 'Resume' : 'Pause';
  element('pause').disabled = !ready;
  element('restart').disabled = !ready;
  element('step').disabled = !ready || !paused;
  element('load-scenario').disabled = !ready;
  dirty = true;
}

async function selectBackend(mode, persist = true) {
  const request = ++selection;
  settings.backend = mode;
  if (persist) save();
  sync();
  element('status').textContent = '';
  if (mode === 'gpu' && !gpu) {
    element('status').textContent = 'Starting WebGPU…';
    try {
      const { createGpu } = await import('./gpu.js');
      const created = await createGpu(canvas.gpu, () => {
        if (gpu !== created) return;
        gpu = undefined;
        gpuWorlds.clear();
        if (settings.backend === 'gpu') fallback('The WebGPU device was lost.');
      });
      // Do not start a second device on the same canvas while a request is pending.
      gpu = created;
    } catch (error) {
      if (request === selection) fallback(error.message);
      return;
    } finally {
      element('backend').disabled = false;
    }
  }
  if (request !== selection) return;
  backend = mode;
  pendingSteps = 0;
  debt = 0;
  element('status').textContent = '';
  sync();
  tools.refresh();
}

function fallback(message) {
  selectBackend('cpu');
  element('status').textContent = `${message} Using CPU.`;
}

function updateParameter(name, value) {
  if (!Object.hasOwn(preset(), name) || !Number.isFinite(value)) return false;
  slot()[presetKey()] = cleanParameters(activeView(), { ...preset(), [name]: value });
  save();
  dirty = true;
  return true;
}

function buildControls() {
  const panel = element('controls');
  panel.replaceChildren();
  const sky = activeView() === 'section';
  for (const [title, names] of [
    ...(!wrapped() ? [[volume ? 'Boundary flow' : 'Transport', ['windDirection', 'windSpeed', ...(sky ? ['shear'] : []),
      ...(volume ? ['inletWidth', 'inletVariation', 'inletRipple'] : [])]]] : []),
    ['Formation', sky ? ['stability', 'cap', 'temperature', 'freezing', 'rain',
      ...(!wrapped() ? ['moisture', ...(!volume ? ['lift'] : []), 'upperMoisture', 'moistureHeight'] : [])]
      : ['moisture', 'bandStrength']],
    ...(volume ? [['Surface energy', ['lift', 'thermalVariation', 'thermalScale', ...(wrapped() ? ['moisture', 'sourceCycle'] : [])]]] : []),
    ...(!wrapped() ? [['Inputs and sinks', ['sourceCycle', 'drying']]] : []),
    ['Advanced', ['mixing', 'gradient', ...(!wrapped() ? ['moistureDepth'] : []), 'condensation', 'evaporation',
      ...(volume ? [...(!wrapped() ? ['moistureFalloff'] : []), 'convectionFeedback', 'inversionCooling'] : [])]
      .filter(name => Object.hasOwn(preset(), name))],
    ['Appearance', ['opacity']],
  ]) {
    const group = document.createElement('section');
    group.className = 'control-group';
    const heading = document.createElement('h2');
    heading.textContent = title;
    group.append(heading);
    for (const name of names) {
      const [labelText, min, max, step, , , unit] = parameters[name];
      const boundaryLabels = {
        moisture: 'Low-level inflow moisture', upperMoisture: 'Moisture in inflow layer',
        moistureHeight: 'Inflow layer altitude', moistureDepth: 'Inflow layer thickness',
        windDirection: 'Inflow direction', windSpeed: 'Boundary inflow speed', shear: 'Inflow shear',
        lift: 'Solar ground heating', sourceCycle: 'Heating and front cycle',
      };
      const surfaceLabels = { moisture: 'Ground evaporation', sourceCycle: 'Solar cycle' };
      const caption = (wrapped() && surfaceLabels[name]) || (volume && boundaryLabels[name]) || (sky && name === 'moisture' ? 'Surface moisture'
        : name === 'lift' ? 'Background lift' : labelText);
      const label = document.createElement('label');
      label.className = 'slider';
      const text = document.createElement('span');
      text.textContent = caption;
      const value = document.createElement('output');
      const input = document.createElement('input');
      Object.assign(input, { id: name, type: 'range', min, max, step, value: preset()[name] });
      input.setAttribute('aria-label', caption);
      value.htmlFor = name;
      value.textContent = input.value + unit;
      input.addEventListener('input', () => {
        updateParameter(name, input.valueAsNumber);
        value.textContent = input.value + unit;
      });
      label.append(text, value, input);
      group.append(label);
    }
    panel.append(group);
  }
}

function resetWorld(all) {
  if (all) {
    attachedCpu = undefined;
    cpuWorlds.clear();
    for (const entry of gpuWorlds.values()) entry.gpu.destroy();
    gpuWorlds.clear();
  } else if (backend === 'cpu') {
    if (cpuWorlds.get(activeView()) === attachedCpu) attachedCpu = undefined;
    cpuWorlds.delete(activeView());
  } else {
    gpuWorlds.get(activeView())?.gpu.destroy();
    gpuWorlds.delete(activeView());
  }
  pendingSteps = 0;
  debt = 0;
  dirty = true;
  tools.refresh();
}

colours.forEach((colour, index) => {
  const button = document.createElement('button');
  button.style.setProperty('--slot', colour);
  button.dataset.slot = index;
  button.textContent = index + 1;
  button.setAttribute('aria-label', `Preset ${index + 1}`);
  button.onclick = () => {
    settings.slot = index;
    save();
    buildControls();
    sync();
    tools.refresh();
  };
  element('slots').append(button);
});
for (const view of displayViews) {
  element(view).onclick = () => {
    if (view === settings.view) return;
    settings.view = view;
    pendingSteps = 0;
    debt = 0;
    save();
    buildControls();
    sync();
    tools.refresh();
  };
}
element('edit-slice').onclick = () => element('section').click();
element('reset-camera').onclick = () => camera.reset();
element('backend').onchange = event => {
  if (event.target.value === 'gpu' && !gpu) event.target.disabled = true;
  selectBackend(event.target.value);
};
if (volume) {
  element('size').replaceChildren(...volumeSizes.map(size =>
    new Option(`${size} × ${size} × ${size / 2}`, size)));
}
element('world-mode').onchange = event => {
  settings.worldMode = event.target.value;
  resetWorld(true);
  save();
  buildControls();
  sync();
};
element('size').onchange = event => {
  settings[volume ? 'volumeSize' : 'size'] = Number(event.target.value);
  resetWorld(true);
  save();
  sync();
};
element('seed').onchange = event => {
  const value = event.target.valueAsNumber;
  if (validSeed(value) && value !== settings.seed) {
    settings.seed = value;
    resetWorld(true);
    save();
  }
  sync();
};
element('field').onchange = event => {
  settings.field = event.target.value;
  save();
  sync();
};
element('pause').onclick = () => {
  paused = !paused;
  pendingSteps = 0;
  debt = 0;
  sync();
  tools.renderOverlay();
};
element('step').onclick = () => { if (paused) pendingSteps++; };
element('restart').onclick = () => resetWorld(false);
element('reset').onclick = () => {
  settings.slots[settings.slot] = { satellite: cleanParameters('satellite'), section: cleanParameters('section'),
    wrapped: cleanParameters('section', scenarioParameters('cumulus', true, true)), brush: cleanBrush(), scenario: '' };
  save();
  buildControls();
  dirty = true;
  tools.refresh();
};
for (const [id, scenario] of Object.entries(scenarios)) element('scenario').add(new Option(scenario.title, id));
element('load-scenario').onclick = () => {
  const name = element('scenario').value;
  slot().scenario = name;
  slot()[volume ? presetKey() : 'section'] = cleanParameters('section', scenarioParameters(name, volume, wrapped()));
  if (!volume) settings.view = 'section';
  save();
  buildControls();
  sync();
  resetWorld(false);
};

new ResizeObserver(() => { dirty = true; }).observe(element('viewport'));
document.addEventListener('visibilitychange', () => {
  lastTime = undefined;
  debt = 0;
  dirty = true;
});

function animate(time) {
  requestAnimationFrame(animate);
  if (document.hidden) return;
  const elapsed = lastTime === undefined ? 0 : time - lastTime;
  lastTime = time;
  if (!paused) debt = Math.min(stepTime * 4, debt + elapsed);
  const count = paused ? Math.min(pendingSteps, 4) : Math.min(4, Math.floor((debt + 1e-6) / stepTime));
  if (count || dirty || !paused || benchmark) draw(count);
  if (time - metricStart >= 500) {
    const seconds = (time - metricStart) / 1000;
    element('fps').textContent = Math.round(frameCount / seconds);
    element('hz').textContent = Math.round(tickCount / seconds);
    frameCount = 0;
    tickCount = 0;
    metricStart = time;
  }
}

function draw(count) {
  const target = canvas[backend];
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const maxPixels = settings.view === 'orbit' ? 640 : 1024;
  const scale = Math.min(ratio, maxPixels / Math.max(1, target.clientWidth, target.clientHeight));
  const pixelWidth = Math.max(1, Math.round(target.clientWidth * scale));
  const pixelHeight = Math.max(1, Math.round(target.clientHeight * scale));
  if (target.width !== pixelWidth) target.width = pixelWidth;
  if (target.height !== pixelHeight) target.height = pixelHeight;
  const current = world();
  const p = preset();
  const view = settings.view;
  const [width, height, depth] = current.dimensions;
  let used = 0;
  const ticks = Array.from({ length: count }, (_, index) => {
    const batch = brushBatch(current, used, true);
    used += batch.used;
    return { values: weatherTick(p, current.tick + index, current.dimensions, activeView() === 'section',
      batch.brush.length / 8, settings.seed, wrapped()), brush: batch.brush };
  });
  const section = view === 'section';
  const slice = tools.slice(depth);
  const vapour = settings.field === 'vapour';
  const time = (current.tick + count) / 60;
  const pose = view === 'orbit' ? camera.parameters(pixelWidth, pixelHeight, p.opacity, vapour, width, time) : null;
  const display = { opacity: p.opacity, vapour, section, slice, camera: pose, time };
  const sample = benchmark;
  const completed = () => {
    frameCount++;
    tickCount += count;
    if (!sample || sample !== benchmark) return;
    const time = performance.now();
    if (sample.last !== undefined) sample.intervals.push(time - sample.last);
    sample.last = time;
    sample.frames++;
    sample.ticks += count;
  };
  if (backend === 'gpu') {
    if (!current.gpu.frame(ticks, display, completed, sample ? value => sample.gpu.push(value) : undefined)) return;
  } else {
    for (const { values, brush } of ticks) {
      new Float32Array(wasm.memory.buffer, wasm.weather_parameters(), values.length).set(values);
      if (brush.length) new Float32Array(wasm.memory.buffer, wasm.weather_brushes(), brush.length).set(brush);
      wasm.weather_tick();
    }
    if (pose) {
      renderCpu.orbit(cpuState(current), current, current.tick + count, pose);
    } else {
      const rows = section || depth === 1 ? height : depth;
      const projection = wasm.weather_projection(width, height, depth, Number(section), slice);
      renderCpu.plane(new Float32Array(wasm.memory.buffer, projection, width * rows * 4),
        width, rows, display.opacity, display.vapour, section, time);
    }
    completed();
  }
  if (paused) pendingSteps -= count;
  else debt = Math.max(0, debt - count * stepTime);
  current.tick += count;
  if (used) {
    current.strokes.splice(0, used);
    if (paused) tools.renderOverlay();
  }
  dirty = false;
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
window.cloudFormationTest = {
  settings() {
    const worlds = backend === 'gpu' ? gpuWorlds : cpuWorlds;
    const current = worlds.get(activeView());
    return structuredClone({ ...settings, activeBackend: backend, paused, volume, tick: current?.tick ?? 0,
      pins: current?.pins ?? [], pendingStrokes: current?.strokes.length ?? 0, parameters: preset() });
  },
  setParameter(name, value) {
    if (!updateParameter(name, value)) return false;
    buildControls();
    return true;
  },
  async snapshot({ full = false } = {}) {
    if (!ready) throw new Error('The simulation is still starting.');
    const current = world();
    const { dimensions, tick } = current;
    const metadata = { view: settings.view, backend, size: dimensions[0], seed: settings.seed, tick, dimensions };
    const fields = current.gpu ? await current.gpu.snapshot() : cpuState(current).slice();
    if (full) return { ...metadata, fields };
    const state = new Float32Array(fields.length / 4);
    for (let i = 0; i < state.length; i += 2) {
      state[i] = fields[i * 4];
      state[i + 1] = Math.min(1, fields[i * 4 + 1] + fields[i * 4 + 2]);
    }
    return { ...metadata, state };
  },
  startBenchmark() {
    benchmark = { start: performance.now(), frames: 0, ticks: 0, intervals: [], gpu: [] };
  },
  stopBenchmark() {
    if (!benchmark) return null;
    const sample = benchmark;
    benchmark = undefined;
    const seconds = (performance.now() - sample.start) / 1000;
    const intervals = sample.intervals.sort((a, b) => a - b);
    const percentile = p => intervals[Math.max(0, Math.ceil(intervals.length * p) - 1)] ?? null;
    return {
      seconds, meanFps: sample.frames / seconds, simulationHz: sample.ticks / seconds,
      p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99),
      gpuTimings: sample.gpu.length ? {
        computeMeanMs: mean(sample.gpu.map(item => item.computeMs)),
        renderMeanMs: mean(sample.gpu.map(item => item.renderMs)),
      } : null,
    };
  },
};

buildControls();
sync();
try {
  wasm = await loadCpu();
  renderCpu = cpuRenderer(canvas.cpu);
  ready = true;
  if (settings.backend === 'gpu') {
    element('backend').disabled = true;
    selectBackend('gpu', false);
  }
  sync();
  draw(0);
  tools.refresh();
  requestAnimationFrame(animate);
} catch (error) {
  element('status').textContent = error.message;
  ready = false;
  sync();
}
