import { cleanParameters, independentSettings, scenarios, weatherCellStride, weatherTick, weatherWorld } from './model.js';
import { cpuRenderer, loadCpu } from './cpu.js';
import { orbitCamera } from './orbit.js';
import { buildWeatherControls } from './controls.js';
import { addSettingInfo } from './setting-info.js';

const element = id => document.getElementById(id);
const key = 'cloud-formation-test.settings.v1';
const displayViews = ['orbit', 'satellite', 'section'];
const volumeHeights = new Map([[32, 16], [64, 32], [128, 64], [256, 64]]);
const volumeLabel = (side, height) => `${side} × ${side} × ${height}`;
const stepTime = 1000 / 60;
const colours = ['#87e0d4', '#88b9fa', '#b6a3f0', '#e6a4cc', '#efbb83', '#cbdc87'];
const validSeed = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

function loadSettings() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(key)); } catch {}
  return {
    view: displayViews.includes(raw?.volumeView) ? raw.volumeView : 'orbit',
    preferredBackend: raw?.preferredBackend === 'cpu' ? 'cpu' : 'gpu',
    volumeSize: volumeHeights.has(raw?.volumeSize) ? raw.volumeSize : 64,
    seed: validSeed(raw?.seed) ? raw.seed : 1,
    field: ['vapour', 'precipitation'].includes(raw?.field) ? raw.field : 'cloud',
    dynamicLighting: raw?.dynamicLighting === true,
    sunAngle: Number.isFinite(raw?.sunAngle) ? Math.min(180, Math.max(0, Math.round(raw.sunAngle))) : 28,
    slot: Number.isInteger(raw?.slot) && raw.slot >= 0 && raw.slot < 6 ? raw.slot : 0,
    slots: colours.map((_, index) => ({
      wrapped: cleanParameters({ ...scenarios.cumulus, ...raw?.slots?.[index]?.wrapped }),
    })),
  };
}

const settings = loadSettings();
const slot = () => settings.slots[settings.slot];
const preset = () => slot().wrapped;
function save() {
  const { view, ...saved } = settings;
  try {
    localStorage.setItem(key, JSON.stringify({ ...saved, volumeView: view }));
  } catch {}
}

const worlds = {};
const canvas = { cpu: element('cpu'), gpu: element('gpu') };
let wasm, renderCpu, gpu;
let backend = settings.preferredBackend;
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
const sectionDepth = element('section-depth');
const lightingToggle = element('dynamic-lighting');
const sunAngle = element('sun-angle');
const camera = orbitCamera(canvas, () => ready && settings.view === 'orbit', () => { dirty = true; });

function cellCount(dimensions) {
  const [w, h, d] = dimensions;
  return w * h * d;
}

function cpuState(current) {
  const pointer = wasm.weather_state();
  return new Float32Array(wasm.memory.buffer, pointer, cellCount(current.dimensions) * weatherCellStride);
}

function cpuUpload(dimensions) {
  const count = cellCount(dimensions);
  const pointer = wasm.weather_upload_state(count);
  if (!pointer) throw new Error('This device could not allocate memory for the selected resolution.');
  return new Float32Array(wasm.memory.buffer, pointer, count * weatherCellStride);
}

function world() {
  if (!worlds[backend]) {
    const size = settings.volumeSize;
    const dimensions = [size, volumeHeights.get(size), size];
    const destination = backend === 'cpu' ? cpuUpload(dimensions) : undefined;
    const initial = weatherWorld(dimensions, settings.seed, preset(), destination, destination ? weatherCellStride : 8);
    const current = { tick: 0, forcingCycles: 0, dimensions };
    if (destination) wasm.weather_prepare_wrapped(...dimensions);
    else current.gpu = gpu.world(initial);
    worlds[backend] = current;
  }
  return worlds[backend];
}

function syncView() {
  const orbit = settings.view === 'orbit';
  const section = settings.view === 'section';
  element('canvas-controls').hidden = !orbit && !section;
  element('inspect-slice').hidden = !orbit;
  element('reset-camera').hidden = !orbit;
  element('slice-label').hidden = !section;
  element('lighting-controls').hidden = !orbit || settings.field !== 'cloud';
  element('rainbow-view').hidden = !orbit || !settings.dynamicLighting || settings.field !== 'cloud';
  const depth = sectionDepth.value + '%';
  element('slice-title').textContent = 'Depth ' + depth;
  sectionDepth.setAttribute('aria-valuetext', depth);
  element('view-label').textContent = orbit ? '3D ATMOSPHERE' : section ? 'CROSS-SECTION' : 'SATELLITE';
  dirty = true;
}

function sync() {
  for (const view of displayViews) element(view).setAttribute('aria-pressed', view === settings.view);
  for (const mode of Object.keys(canvas)) {
    canvas[mode].hidden = mode !== backend;
    canvas[mode].classList.toggle('orbit-camera', settings.view === 'orbit');
  }
  for (const button of element('slots').children) {
    button.setAttribute('aria-pressed', Number(button.dataset.slot) === settings.slot);
  }
  element('backend').value = backend;
  element('size').value = settings.volumeSize;
  element('seed').value = settings.seed;
  element('field').value = settings.field;
  lightingToggle.checked = settings.dynamicLighting;
  sunAngle.disabled = !settings.dynamicLighting;
  sunAngle.value = settings.sunAngle;
  const angle = settings.sunAngle;
  const phase = angle === 0 ? 'Sunrise' : angle === 180 ? 'Sunset' : angle === 90 ? 'Noon'
    : angle < 90 ? 'Morning' : 'Afternoon';
  element('sun-angle-value').textContent = `${angle}° · ${phase}`;
  sunAngle.setAttribute('aria-valuetext', element('sun-angle-value').textContent);
  element('dimensions').textContent = volumeLabel(settings.volumeSize, volumeHeights.get(settings.volumeSize));
  syncView();
  const vapour = settings.field === 'vapour';
  element('legend').dataset.vapour = vapour;
  element('legend-min').textContent = vapour ? 'Dry' : 'Clear';
  element('legend-max').textContent = vapour ? 'Humid' : 'Dense';
  element('pause').textContent = paused ? 'Resume' : 'Pause';
  element('pause').disabled = !ready;
  element('restart').disabled = !ready;
  element('step').disabled = !ready || !paused;
  element('load-scenario').disabled = !ready;
}

async function selectBackend(mode, fallbackReason) {
  const control = element('backend');
  const status = element('status');
  control.disabled = true;
  ready = false;
  sync();
  control.value = mode;
  status.textContent = mode === 'gpu' ? 'Starting WebGPU…' : 'Starting CPU…';
  try {
    if (mode === 'gpu' && !gpu) {
      const { createGpu } = await import('./gpu.js');
      const created = await createGpu(canvas.gpu, () => {
        if (gpu !== created) return;
        gpu = undefined;
        delete worlds.gpu;
        if (ready && backend === 'gpu') selectBackend('cpu', 'The WebGPU device was lost.');
      });
      gpu = created;
    } else if (mode === 'cpu' && !renderCpu) {
      wasm = await loadCpu();
      renderCpu = cpuRenderer(canvas.cpu);
    }
    backend = mode;
    ready = true;
    pendingSteps = 0;
    debt = 0;
    lastTime = undefined;
    status.textContent = fallbackReason ? `${fallbackReason} Using CPU.` : '';
  } catch (error) {
    if (mode === 'gpu') return selectBackend('cpu', error.message);
    if (gpu) {
      backend = 'gpu';
      ready = true;
    }
    status.textContent = fallbackReason ? `${fallbackReason} CPU startup failed. ${error.message}` : error.message;
  }
  control.disabled = false;
  sync();
}

function updateParameter(name, value) {
  if (!Object.hasOwn(preset(), name) || !Number.isFinite(value)) return false;
  slot().wrapped = cleanParameters({ ...preset(), [name]: value });
  save();
  dirty = true;
  return true;
}

function buildControls() {
  buildWeatherControls(element('controls'), { preset: preset(), update: updateParameter });
}

function resetWorld(all = false) {
  if (all || backend === 'cpu') delete worlds.cpu;
  if (all || backend === 'gpu') {
    worlds.gpu?.gpu.destroy();
    delete worlds.gpu;
  }
  pendingSteps = 0;
  debt = 0;
  dirty = true;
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
    sync();
  };
}
sectionDepth.oninput = syncView;
element('inspect-slice').onclick = () => element('section').click();
element('reset-camera').onclick = () => camera.reset();
element('rainbow-view').onclick = () => camera.faceRainbow(settings.sunAngle);
lightingToggle.onchange = () => {
  settings.dynamicLighting = lightingToggle.checked;
  save();
  sync();
};
sunAngle.oninput = () => {
  settings.sunAngle = sunAngle.valueAsNumber;
  save();
  sync();
};
element('backend').onchange = event => {
  settings.preferredBackend = event.target.value;
  save();
  selectBackend(settings.preferredBackend);
};
element('size').replaceChildren(...Array.from(volumeHeights, ([size, height]) =>
  new Option(volumeLabel(size, height), size)));
element('size').onchange = event => {
  const previous = settings.volumeSize;
  settings.volumeSize = Number(event.target.value);
  try {
    resetWorld(true);
    if (ready) world();
  } catch (error) {
    settings.volumeSize = previous;
    resetWorld(true);
    element('status').textContent = error.message;
  }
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
};
element('step').onclick = () => { if (paused) pendingSteps++; };
element('restart').onclick = () => resetWorld();
function applyConditions(conditions) {
  slot().wrapped = cleanParameters(conditions);
  resetWorld(true);
  save();
  buildControls();
}
element('reset').onclick = () => applyConditions(scenarios.cumulus);
for (const [id, scenario] of Object.entries(scenarios)) element('scenario').add(new Option(scenario.title, id));
element('load-scenario').onclick = () => {
  const preserved = Object.fromEntries(independentSettings.map(key => [key, preset()[key]]));
  applyConditions({ ...scenarios[element('scenario').value], ...preserved });
};

new ResizeObserver(() => { dirty = true; }).observe(element('viewport'));
document.addEventListener('visibilitychange', () => {
  lastTime = undefined;
  debt = 0;
  dirty = true;
});

function animate(time) {
  requestAnimationFrame(animate);
  if (!ready || document.hidden || document.body.dataset.simulation !== 'clouds') {
    lastTime = undefined;
    return;
  }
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
  const cycleStep = 1 / (60 * p.sourceCycle);
  const ticks = Array.from({ length: count }, (_, index) =>
    weatherTick(p, current.dimensions, settings.seed, current.forcingCycles + index * cycleStep));
  const section = view === 'section';
  const slice = section ? Math.min(depth - 1, Math.floor(sectionDepth.valueAsNumber / 100 * depth)) : 0;
  const vapour = settings.field === 'vapour';
  const precipitationOnly = settings.field === 'precipitation';
  const time = (current.tick + count) / 60;
  const pose = view === 'orbit' ? camera.parameters(pixelWidth, pixelHeight, p.opacity, vapour, width, time,
    settings.dynamicLighting && settings.field === 'cloud' ? settings.sunAngle : undefined, precipitationOnly) : null;
  const display = { opacity: p.opacity, vapour, precipitationOnly, section, slice, camera: pose, time };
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
    const computeStart = sample ? performance.now() : 0;
    for (const values of ticks) {
      new Float32Array(wasm.memory.buffer, wasm.weather_parameters(), values.length).set(values);
      wasm.weather_tick();
    }
    const renderStart = sample ? performance.now() : 0;
    if (pose) {
      const bytes = width * height * depth * 4;
      renderCpu.orbit(() => new Uint8Array(wasm.memory.buffer, wasm.weather_rgba(width, height, depth), bytes),
        current, current.tick + count, pose,
        () => new Uint8Array(wasm.memory.buffer, wasm.weather_frozen_rgba(width, height, depth), bytes));
    } else {
      const rows = section ? height : depth;
      const projection = wasm.weather_projection(width, height, depth, Number(section), slice);
      renderCpu.plane(new Float32Array(wasm.memory.buffer, projection, width * rows * 4),
        width, rows, display.opacity, display.vapour, section, time,
        () => new Float32Array(wasm.memory.buffer,
          wasm.weather_frozen_projection(width, height, depth, Number(section), slice), width * rows * 2),
        precipitationOnly);
    }
    if (sample) {
      sample.cpu.frames++;
      sample.cpu.ticks += count;
      sample.cpu.computeMs += renderStart - computeStart;
      sample.cpu.submitMs += performance.now() - renderStart;
    }
    completed();
  }
  if (paused) pendingSteps -= count;
  else debt = Math.max(0, debt - count * stepTime);
  current.tick += count;
  current.forcingCycles += count * cycleStep;
  dirty = false;
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
window.cloudFormationTest = {
  settings() {
    const current = worlds[backend];
    return structuredClone({ ...settings, backend, activeBackend: backend, paused, tick: current?.tick ?? 0,
      forcingPhase: (current?.forcingCycles ?? 0) % 1, parameters: preset() });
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
    const state = new Float32Array(fields.length / weatherCellStride * 2);
    for (let i = 0; i < state.length; i += 2) {
      const offset = i / 2 * weatherCellStride;
      state[i] = fields[offset];
      state[i + 1] = Math.min(1, fields[offset + 1] + fields[offset + 2]);
    }
    return { ...metadata, state };
  },
  startBenchmark() {
    benchmark = { start: performance.now(), frames: 0, ticks: 0, intervals: [], gpu: [],
      cpu: { frames: 0, ticks: 0, computeMs: 0, submitMs: 0 } };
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
      cpuTimings: sample.cpu.frames ? {
        computeMsPerTick: sample.cpu.ticks ? sample.cpu.computeMs / sample.cpu.ticks : null,
        submitMsPerFrame: sample.cpu.submitMs / sample.cpu.frames,
      } : null,
      gpuTimings: sample.gpu.length ? {
        computeMeanMs: mean(sample.gpu.map(item => item.computeMs)),
        renderMeanMs: mean(sample.gpu.map(item => item.renderMs)),
      } : null,
    };
  },
};

for (const label of document.querySelectorAll('[data-setting-info]')) {
  addSettingInfo(label, label.htmlFor, label.dataset.settingInfo || undefined);
}
buildControls();
await selectBackend(settings.preferredBackend);
requestAnimationFrame(animate);
