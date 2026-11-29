import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { cleanParameters, scenarioParameters, weatherParameterCount, weatherTick, weatherWorld } from '../web/model.js';

const files = process.argv.length > 2 ? process.argv.slice(2) : ['build/cloud.wasm'];
const modes = ['wrapped', 'edges'];
for (const file of files) {
  const { instance: { exports: wasm } } = await WebAssembly.instantiate(await readFile(file));
  for (const width of [64, 128]) for (const mode of modes) {
    const wrapped = mode === 'wrapped';
    const dimensions = [width, width / 2, width];
    const seed = 1, scenario = 'cumulus';
    const settings = cleanParameters('section', scenarioParameters(scenario, true, wrapped), mode);
    const { state } = weatherWorld(dimensions, true, seed, scenario, wrapped, settings);
    const warmup = 120, ticks = width === 128 ? 30 : 80;
    const inputs = Array.from({ length: warmup + ticks }, (_, tick) =>
      weatherTick(settings, tick, dimensions, true, 0, seed, wrapped));
    const samples = [];
    for (let trial = 0; trial < 3; trial++) {
      const upload = wasm.weather_upload_state?.(state.length / 8) ?? wasm.weather_state();
      if (!upload) throw new Error('Could not allocate the simulation state.');
      new Float32Array(wasm.memory.buffer, upload, state.length).set(state);
      if (wrapped) wasm.weather_prepare_wrapped?.(...dimensions);
      const config = new Float32Array(wasm.memory.buffer, wasm.weather_parameters(), weatherParameterCount);
      for (let tick = 0; tick < warmup; tick++) {
        config.set(inputs[tick]);
        wasm.weather_tick();
      }
      const start = performance.now();
      for (let tick = warmup; tick < inputs.length; tick++) {
        config.set(inputs[tick]);
        wasm.weather_tick();
      }
      samples.push((performance.now() - start) / ticks);
    }
    samples.sort((a, b) => a - b);
    console.log(`${file}  ${dimensions.join('×')}  ${mode}  ${samples[1].toFixed(2)} ms/tick (median)`);
  }
}
