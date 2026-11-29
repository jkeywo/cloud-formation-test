import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { cleanParameters, scenarios, weatherCellStride, weatherParameterCount, weatherTick, weatherWorld } from '../web/model.js';

const files = process.argv.length > 2 ? process.argv.slice(2) : ['build/cloud.wasm'];
for (const file of files) {
  const { instance: { exports: wasm } } = await WebAssembly.instantiate(await readFile(file));
  const stride = wasm.weather_frozen_rgba ? weatherCellStride : 8;
  for (const width of [64, 128]) {
    const dimensions = [width, width / 2, width];
    const seed = 1;
    const settings = cleanParameters(scenarios.cumulus);
    const { state } = weatherWorld(dimensions, seed, settings, undefined, stride);
    const warmup = 120, ticks = width === 128 ? 30 : 80;
    const inputs = Array.from({ length: warmup + ticks }, (_, tick) =>
      weatherTick(settings, dimensions, seed, tick / (60 * settings.sourceCycle)));
    const samples = [];
    for (let trial = 0; trial < 3; trial++) {
      const upload = wasm.weather_upload_state?.(state.length / stride) ?? wasm.weather_state();
      if (!upload) throw new Error('Could not allocate the simulation state.');
      new Float32Array(wasm.memory.buffer, upload, state.length).set(state);
      wasm.weather_prepare_wrapped?.(...dimensions);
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
    console.log(`${file}  ${dimensions.join('×')}  ${samples[1].toFixed(2)} ms/tick (median)`);
  }
}
