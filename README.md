# Cloud Formation Lab

A browser lab for cloud formation cellular automata, following the CPU/GPU workflow of [Boids-test](https://github.com/jkeywo/boids-test). Adjust atmospheric conditions and watch patches, decks, storm towers and ice clouds evolve. The model uses qualitative rules for experimentation.

## Run locally

Install Python 3, Node.js, and Emscripten 4.0.23. Activate the SDK, install it in `.tools/emsdk`, or pass `--sdk PATH` to use an existing SDK checkout.

```sh
python tools/build.py --test
python -m http.server 8080 --directory build/site
```

Open [localhost:8080](http://localhost:8080). The Wasm path uses WebGL 2. WebGPU requires a compatible browser and driver on HTTPS or localhost.

## Controls

- The lab starts on **GPU · WebGPU** by default and falls back to **CPU · Wasm** if WebGPU is unavailable. A backend you select is remembered across visits.
- The **3D** view opens by default. Drag with one finger or a mouse to orbit the atmosphere. Use the mouse wheel to zoom, or focus the canvas and use the arrow keys to orbit. **Reset camera** restores the opening angle.
- In the 3D cloud-water view, the settings sidebar has a **Lighting** section. Enable **Dynamic lighting** for atmospheric scattering, cloud shadows on the ground, and light shafts through gaps in the clouds. **Sun angle** sweeps from sunrise at 0° through noon at 90° to sunset at 180°. These controls affect the rendering while paused or running. [NASA · Crepuscular rays and light scattering](https://science.nasa.gov/earth/earth-observatory/crepuscular-rays-and-light-scattering-150090/)
- The cloud-water views show rain in blue, snow in white, and hail in lavender. Select **Precipitation** to isolate the falling particles. **Sunshower**, **Snow showers**, and **Hailstorm** set atmospheric conditions for each. Cloud ice can aggregate into snow, and hail grows by collecting supercooled water in updrafts. Falling ice can melt into rain. [NOAA · Hail](https://www.noaa.gov/jetstream/hail) · [National Weather Service · Winter precipitation](https://www.weather.gov/lmk/winter-precip)
- With **Dynamic lighting** on, orbit to put the Sun behind the camera and look toward the rain. A primary rainbow can appear roughly 40–42° from the direction opposite the Sun, where rain and unobstructed sunlight coincide. [WMO · Primary rainbow](https://cloudatlas.wmo.int/en/primary-rainbow.html)
- Air and clouds cross each horizontal seam into the opposite side of the world. The ground supplies heat and evaporation, and falling rain drains out at the ground.
- **Satellite** projects the atmosphere from above. **Cross-section** shows a vertical slice at the selected depth. All three views share the same atmosphere. Each compute backend resumes its previous atmosphere when selected.
- **Simulation** → **Resolution** offers **32 × 32 × 16**, **64 × 64 × 32** (default), **128 × 128 × 64**, and **256 × 256 × 64**. The largest grid adds horizontal detail and needs more memory. Changing the resolution or seed restarts the atmosphere on both backends.
- **Seed** selects repeatable spatial patterns for the initial humidity, surface heating and ground wetness.
- **Pause** freezes the simulation, **Step** advances it one tick, and **Restart** rebuilds the active atmosphere from its current seed and conditions.
- The six numbered slots autosave slider values. **Load scenario** sets the atmospheric conditions and restarts both backends from clear air. Cloud-process and appearance settings carry over. **Reset preset** restores the default Cumulus settings for the active slot.

### Weather sliders

Heights and layer thicknesses are percentages of the simulated column. Relative strengths and rates represent positions on the model’s control ranges. Cycle durations are in simulation seconds at 60 ticks per second. Open the **ⓘ** beside a setting for a description of the real-world process, the lab’s approximation, and a source.

| Controls | Effect in the model |
| --- | --- |
| **Solar ground heating**, **Ground evaporation**, **Heating cycle duration** | Surface heating supplies buoyancy. Evaporation supplies vapour according to the ground wetness and how far the surface air is from saturation. The cycle duration sets how quickly the surface forcing changes. |
| **Buoyancy damping**, **Inversion height**, **Inversion strength** | Greater damping weakens vertical motion. A lower inversion limits the depth of thermals. A stronger inversion warms the air and reduces updrafts through it. Zero strength switches off both effects. |
| **Initial moisture** | The boundary-layer and free-atmosphere relative humidity set the starting moisture profile. The readouts use liquid-water saturation as the reference. The moist-layer controls describe an optional layer within that profile. Restart applies the profile. |
| **Air temperature offset**, **Saturation decrease with height**, **Reference freezing level** | Warmer air needs more vapour to saturate. The saturation gradient approximates the effect of cooler air aloft. The reference freezing level gives the baseline for the transition toward ice, which also depends on local heating and cooling. |
| **Expansion cooling**, **Latent heat exchange** | Expansion cooling strengthens cooling in rising air and compression warming in sinking air. Latent heat exchange sets how strongly condensation warms and evaporation cools the air. |
| **Turbulent mixing**, **Condensation rate**, **Cloud evaporation rate**, **Precipitation formation** | Mixing exchanges water and heat between nearby cells. Condensation and cloud evaporation set how quickly vapour and condensed water change phase. Precipitation formation controls the conversion of suspended cloud into falling precipitation. |

## Cloud scenarios

| Scenario | Try adjusting |
| --- | --- |
| Cumulus | Seeded surface heating creates thermals that peak at different times. Adjust **Boundary-layer relative humidity** and **Expansion cooling** to see how much ascent the air needs to reach saturation. |
| Stratus | A moist layer in a stable atmosphere develops into a deck with clear air below it. Adjust **Inversion height** and **Initial moist-layer altitude** to change where the deck develops. |
| Stratocumulus | A moist low layer beneath drier air develops a broken deck under weak surface heating. Cooling at exposed cloud tops drives descending air. |
| Cumulonimbus | Strong surface heating and low stability support deep convection. Cold air aloft supports ice, and rain falls beneath. |
| Cirrus | A patchy, cold and moist upper layer supports ice at humidity below liquid-water saturation. The ice can dissipate as the initial moisture disperses. |

The 3D automaton updates pressure from local convergence and accelerates air down pressure gradients. Water moves by shared fluxes between cells. Condensation, evaporation in the air, freezing, and melting transfer water between fields. **Ground evaporation** adds vapour at the bottom layer. Rain can evaporate on the way down, and whatever reaches the ground leaves the atmospheric budget. The ground uses a prescribed wetness pattern and has no simulated reservoir. **Solar ground heating** supplies heat at the bottom layer. The cap limits rise, and cooler air can descend. The ceiling and ground close the vertical air boundaries.

Exposed liquid cloud tops lose heat through a local approximation of longwave radiation. Cloud directly overhead shields the layer below, and moist overlying air reduces the cooling. The model carries the resulting colder air in the same heat field as solar warming. The rule applies across all scenarios. [Cloud-topped boundary layers](https://www.weather.gov/media/zhu/ZHU_Training_Page/clouds/planetary_boundary_layer/2.4_cloudy_bl.pdf)

Cloud forms wherever the local vapour content exceeds the saturation threshold for liquid water or ice. A rising parcel can cool to its dew point and form an elevated base. Saturated air at ground level can form fog. The thresholds use a simplified temperature and saturation profile in model units. The **Vapour** view shows the otherwise invisible moisture field. [NOAA · How Clouds Form](https://www.noaa.gov/jetstream/clouds/how-clouds-form) · [National Weather Service · Humidity](https://www.weather.gov/lmk/humidity)

Heating patches and surface wetness evolve by blending seeded noise fields over simulation time. Wrapped surface noise stays continuous across both horizontal seams. Rendered cloud texture also moves with the simulation clock and freezes when paused.

## Cloud Droplets

Open the **Droplets** tab to explore cloud microphysics in a vertical slice. A particle can carry liquid water, ice, or both. Local rules condense or evaporate liquid water, deposit or sublimate ice, and freeze or melt particles in response to temperature. Particles move through updrafts and turbulence and can stick when they collide. Rain and snow settle at different rates. Particles that settle through the bottom are collected, and the sides wrap. The grid, times and mass units are illustrative. [National Weather Service · Winter precipitation](https://www.weather.gov/lmk/winter-precip)

- **Warm rain**, **Suspended cloud**, **Virga**, **Snow**, and **Fog** apply different temperature, humidity, airflow and particle settings. **Surface cooling** can bring ground-level air to saturation and form a shallow layer of liquid droplets. [National Weather Service · Radiation fog](https://www.weather.gov/safety/fog-radiation)
- **Vapour overlay** shows relative humidity with respect to liquid water, with supersaturation in green. The collection counters report cumulative liquid and ice mass at the bottom in model units.
- **Pause**, **Step**, **Restart**, **Resolution**, and **Seed** work independently of the Clouds tab. Switching tabs holds the inactive simulation at its current state.
- WebGPU runs the cell updates on the GPU with a JavaScript CPU fallback. Both backends use the same integer rules and a shared display. Switching backends carries over the most recent completed step.

## Tests and diagnostics

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release
cmake --build build/native --config Release
ctest --test-dir build/native -C Release --output-on-failure
npm ci
npx playwright install chromium
npm run test:droplets
npm run test:browser
npm run test:gpu
```

Browser checks serve the production build under `/cloud-formation-test/` and write screenshots to `artifacts/`. GPU checks compare every cell of the CPU and GPU atmospheres at startup and after one and 60 ticks. Set `GPU_SOFTWARE=1` for Chromium's software adapter or `BROWSER_CHANNEL=chrome` for installed Chrome. For a Firefox CPU check, install Firefox through Playwright and set `BROWSER_ENGINE=firefox`.

Run `node tests/browser.cjs --volume-touch` to test orbit rotation and view switching on a mobile Chromium viewport.

### Performance

Use `node tools/benchmark.mjs build/cloud.wasm` to measure the Wasm simulation independently of browser rendering and the 60 Hz playback target. Pass multiple binaries implementing the same model to compare builds. The benchmark starts from the Cumulus preset with seed 1, warms up for 120 ticks, and takes the median of three runs. The table records the workload used for the SIMD optimization release.

| World | Grid | Before (0165f91) | Optimized Wasm | Speedup |
| --- | --- | ---: | ---: | ---: |
| Wrapped | 64 × 64 × 32 | 5.25 ms/tick | 0.97 ms/tick | 5.4× |
| Wrapped | 128 × 128 × 64 | 56.93 ms/tick | 15.43 ms/tick | 3.7× |

Measurements used Node.js 24 on Windows with an Intel Core Ultra 9 275HX. The Wrapped Wasm path processes four adjacent cells with SIMD. It skips cloud, ice, and rain transport where the relevant rows are empty and reuses the spatial noise samples between time slices. The CPU renderer also packs RGBA volume data in Wasm before uploading it to WebGL. Browsers without Wasm SIMD use the scalar build.

In a 1320 × 880 Chrome 158 window on the same machine, the largest Wrapped Cumulus 3D view rose from **4.6 to 59.6 FPS** and from **17.3 to 59.6 simulation ticks/s** on CPU. Each four-second sample started at tick 120 with the same camera and scenario. The 60 Hz playback target limits displayed gains once it is reached.

On the hardware-backed NVIDIA Blackwell WebGPU adapter, the median compute time across three batches of 120 identical-config ticks dropped from **0.106 to 0.087 ms/tick** at the largest Wrapped grid. WebGPU batches multiple queued ticks in a single compute pass.

Run `node tests/browser.cjs --volume` or `node tests/browser.cjs --volume --gpu` for a 60-second Cumulonimbus benchmark. Set `BROWSER_CHANNEL=chrome` for installed Chrome.

Use the browser console to inspect settings and run a sustained benchmark:

```js
cloudFormationTest.settings()
cloudFormationTest.setParameter('lift', 1.25)
cloudFormationTest.startBenchmark()
// After sampling the selected scenario, for example for 60 seconds:
cloudFormationTest.stopBenchmark()
```

The report includes achieved simulation Hz, mean FPS, and p50/p95/p99 frame intervals. CPU timings include time per simulation tick and time per frame to prepare and submit the WebGL draw. WebGPU reports compute and render pass times when timestamp queries are available. GPU frame counters use completed submissions. Software-adapter results are functional checks. Use a hardware-backed browser for throughput measurements. `await cloudFormationTest.snapshot()` returns metadata and interleaved vapour and total cloud. Pass `{ full: true }` to inspect the full cell records. The first four fields are vapour, liquid cloud, ice, and rain. The next four are the signed heat anomaly, pressure, X velocity, and Z velocity. Pressure and velocities use `0.5` as neutral. GPU snapshots use explicit readback.

## GitHub Pages

Create a GitHub repository for this project and set **Settings → Pages → Source** to **GitHub Actions**. Push to `main` to run the checks and publish `build/site`. Pull requests run the checks. The release packages CSS, JavaScript, shaders, and Wasm under one content-hashed URL, so each page load uses a coherent set of assets.
