# Cloud Formation Lab

A browser lab for cloud formation cellular automata, following the CPU/GPU workflow of [Boids-test](https://github.com/jkeywo/boids-test). Paint moisture, dry air or lift into the atmosphere and watch patches, decks, storm towers and ice clouds evolve. The model uses qualitative rules for experimentation.

## Run locally

Install Python 3, Node.js, and Emscripten 4.0.23. Activate the SDK, install it in `.tools/emsdk`, or pass `--sdk PATH` to use an existing SDK checkout.

```sh
python tools/build.py --test
python -m http.server 8080 --directory build/site
```

Open [localhost:8080](http://localhost:8080). The Wasm path uses WebGL 2. WebGPU requires a compatible browser and driver on HTTPS or localhost.

## Controls

- The **3D** view opens by default. Drag with one finger or a mouse to orbit the atmosphere. Use the mouse wheel to zoom, or focus the canvas and use the arrow keys to orbit. **Reset camera** restores the opening angle.
- **Simulation → World** defaults to **Wrapped**. Air and clouds cross either horizontal seam into the opposite side. The ground supplies heat and evaporation, and falling rain drains out at the ground. **Edge inflow** restores the previous boundary controls and presets. Switching worlds restarts the atmosphere and clears pins. The two modes save their preset settings separately.
- Choose **Satellite** or **Cross-section** to inspect an altitude or depth slice. In **Edge inflow**, strokes and pins snap to the nearest visible edge. Return to **3D** to see the result from any angle. Each CPU or GPU backend resumes its previous atmosphere. Changing the seed rebuilds the worlds.
- Use **Simulation → Resolution** to choose **32 × 32 × 16**, **64 × 64 × 32** (default), **128 × 128 × 64**, or **256 × 256 × 64**. The largest grid has four times as many cells as **128 × 128 × 64** and adds horizontal detail. Changing resolution restarts the atmosphere and clears its pins. Higher resolutions need more memory and can take longer to develop.
- The views share one atmosphere. Satellite shows a top-down projection and paints at the selected altitude. Cross-section displays and paints on the selected depth slice. Brush depth controls how far the effect reaches off that plane. Add `?volume=0` to the URL to use the independent 2D worlds and their original grid sizes. In that mode, Satellite supports moisture and dry-air brushes and moisture pins.
- In **Edge inflow**, drag to apply **Moisture**, **Dry air**, **High pressure**, **Low pressure**, or **Inflow velocity** at the nearest face. **Pin source** makes the selected condition persistent. Choose a source from the list to move or delete it. The independent 2D worlds retain their original tools.
- **Pause** freezes the simulation. Faint brush marks show pending input. **Step** applies pending input as it advances the simulation. A long queue can span multiple ticks. **Restart** rebuilds the active world from its seed, clears brushes and pins, and keeps the pause state.
- **Cloud water** displays shaded liquid clouds, cool-toned ice, and rain below the cloud base. **Vapour** displays the model’s moisture field.
- The six numbered slots autosave parameters and brush settings. **Load scenario** sets the atmospheric conditions and restarts the scene. In 3D, the existing cloud-process and appearance settings carry over between scenarios. **Reset preset** restores defaults for the active slot. Source positions are session state and are cleared by restart or reload.

### Weather sliders

Heights and layer thicknesses are percentages of the simulated column. Relative strengths and rates represent positions on the model’s control ranges. Cycle durations are in simulation seconds at 60 ticks per second. Each slider shows its effect when focused.

| Controls | Effect in the model |
| --- | --- |
| **Wind from**, **Inflow speed**, **Vertical speed shear** | The bearing is measured clockwise from north in the direction the wind comes from. A 270° westerly moves from left to right in Satellite view. Positive shear strengthens the incoming wind with altitude and negative shear weakens it. Pressure gradients drive the interior wind. [National Weather Service wind direction](https://forecast.weather.gov/glossary.php?word=WIND+DIRECTION) |
| **Solar ground heating**, **Ground evaporation**, **Day–night cycle duration** | Surface heating supplies buoyancy and evaporation supplies vapour. The cycle duration changes how quickly heating varies and preserves the current phase. In **Edge inflow**, the forcing cycle also sets the period of the incoming pressure variations. |
| **Atmospheric stability**, **Inversion height**, **Inversion strength** | Greater stability damps vertical motion. A lower inversion limits the depth of thermals. A stronger inversion raises the temperature of the air above it, which makes saturation harder there. |
| **Initial moisture** | In 3D, the boundary-layer and free-atmosphere relative humidity set the starting moisture profile. The readouts use liquid-water saturation as the reference. The moist-layer controls describe an optional layer within that profile. Restart applies the profile. In Edge inflow, the moist-layer altitude and thickness also describe the incoming layer. |
| **Air temperature offset**, **Reference freezing level**, **Minimum cloud altitude** | Warmer air needs more vapour to saturate and raises the onset of ice formation. The freezing-level control moves that transition. Minimum cloud altitude sets the numerical lower bound for visible cloud in 3D. |
| **Condensation rate**, **Cloud evaporation rate**, **Precipitation efficiency** | The first two set how quickly vapour and cloud water change phase. Precipitation efficiency controls the conversion of cloud into falling precipitation. |

## Cloud scenarios

| Scenario | Try adjusting |
| --- | --- |
| Cumulus | Seeded surface heating creates thermals that peak at different times. Adjust **Surface heating contrast** to compare local thermals with broad heating. **Moist convection feedback** controls cooling in rising air and the heat exchange from condensation and evaporation. |
| Stratus | A moist layer in a stable atmosphere develops into a deck with clear air below it. Adjust **Inversion height** and **Initial moist-layer altitude** in Wrapped to change where the deck develops. |
| Stratocumulus | A moist low layer beneath drier air develops a broken deck under weak surface heating. Cooling at exposed cloud tops drives descending air. |
| Cumulonimbus | Strong surface heating and low stability support deep convection in Wrapped. Edge inflow also feeds the tower with a narrow stream of moist air. Cold air aloft supports ice, and rain falls beneath. |
| Cirrus | The Wrapped preset starts with a patchy cold and moist upper layer. Ice can grow there at humidity below liquid-water saturation. Edge inflow supplies a thin, humid upper layer. |

The 3D automaton updates pressure from local convergence and accelerates air down pressure gradients. In **Wrapped**, water moves by shared fluxes between cells. Condensation, evaporation in the air, freezing, and melting transfer water between fields. **Ground evaporation** adds vapour at the bottom layer. Rain can evaporate on the way down, and whatever reaches the ground leaves the atmospheric budget. The ground uses a prescribed wetness pattern and has no simulated reservoir. **Solar ground heating** supplies heat at the bottom layer. The cap limits rise, and cooler air can descend. The ceiling and ground close the vertical air boundaries. **Edge inflow** and the 2D compatibility mode keep their original source and sink rules.

In 3D, exposed liquid cloud tops lose heat through a local approximation of longwave radiation. Cloud directly overhead shields the layer below, and moist overlying air reduces the cooling. The model carries the resulting colder air in the same heat field as solar warming. The rule applies in both worlds and across all scenarios. [Cloud-topped boundary layers](https://www.weather.gov/media/zhu/ZHU_Training_Page/clouds/planetary_boundary_layer/2.4_cloudy_bl.pdf)

Liquid water and ice have separate saturation thresholds in 3D. Below the minimum cloud altitude, moisture stays as vapour and cloud mixed downward evaporates. Cloud can form higher up wherever the air saturates. The **Vapour** view shows the moisture field.

Heating patches, surface wetness and inlet variation evolve by blending seeded noise fields over simulation time. Wrapped surface noise stays continuous across both horizontal seams. Rendered cloud texture also moves with the simulation clock and freezes when paused.

## Tests and diagnostics

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release
cmake --build build/native --config Release
ctest --test-dir build/native -C Release --output-on-failure
npm ci
npx playwright install chromium
npm run test:browser
npm run test:gpu
```

Browser checks serve the production build under `/cloud-formation-test/` and write screenshots to `artifacts/`. GPU checks compare every cell in both views after one and 60 ticks. Set `GPU_SOFTWARE=1` for Chromium's software adapter or `BROWSER_CHANNEL=chrome` for installed Chrome. For a Firefox CPU check, install Firefox through Playwright and set `BROWSER_ENGINE=firefox`.

Run `node tests/browser.cjs --volume-touch` to test touch painting, pin editing, and view switching with a mobile Chromium viewport and injected touch input. Run `node tests/browser.cjs --gpu --volume-parity` to compare every field in the 3D volume on CPU and GPU.

### Shared-volume performance

Use `node tools/benchmark.mjs build/cloud.wasm` to measure the Wasm simulation independently of browser rendering and the 60 Hz playback target. Pass multiple binaries implementing the same model to compare builds. The benchmark starts from the Cumulus preset with seed 1, warms up for 120 ticks, and takes the median of three runs. The table records the workload used for the SIMD optimization release.

| World | Grid | Before (0165f91) | Optimized Wasm | Speedup |
| --- | --- | ---: | ---: | ---: |
| Wrapped | 64 × 64 × 32 | 5.25 ms/tick | 0.97 ms/tick | 5.4× |
| Wrapped | 128 × 128 × 64 | 56.93 ms/tick | 15.43 ms/tick | 3.7× |
| Edge inflow | 64 × 64 × 32 | 3.95 ms/tick | 3.16 ms/tick | 1.3× |
| Edge inflow | 128 × 128 × 64 | 42.16 ms/tick | 35.77 ms/tick | 1.2× |

Measurements used Node.js 24 on Windows with an Intel Core Ultra 9 275HX. The Wrapped Wasm path processes four adjacent cells with SIMD. It skips cloud, ice, and rain transport where the relevant rows are empty and reuses the spatial noise samples between time slices. The CPU renderer also packs RGBA volume data in Wasm before uploading it to WebGL. Browsers without Wasm SIMD use the scalar build.

In a 1320 × 880 Chrome 158 window on the same machine, the largest Wrapped Cumulus 3D view rose from **4.6 to 59.6 FPS** and from **17.3 to 59.6 simulation ticks/s** on CPU. Each four-second sample started at tick 120 with the same camera and scenario. The 60 Hz playback target limits displayed gains once it is reached.

On the hardware-backed NVIDIA Blackwell WebGPU adapter, the median compute time across three batches of 120 identical-config ticks dropped from **0.106 to 0.087 ms/tick** at the largest Wrapped grid. The WebGPU pipelines compile separately for each world type and batch multiple queued ticks in a single compute pass.

The 60-second Cumulonimbus check used four pinned sources, a 1320 × 880 viewport, Chrome 158 on Windows, and an Intel Core Ultra 9 275HX. The target was at least 30 FPS and 30 ticks/s on each backend. CPU measured **60.0 FPS / 60.0 ticks/s** and WebGPU measured **60.0 FPS / 60.0 ticks/s**. The p95 frame interval was 19.2 ms on CPU and 19.9 ms on WebGPU. Reproduce with `node tests/browser.cjs --volume` and `node tests/browser.cjs --volume --gpu`, with `BROWSER_CHANNEL=chrome` for the installed browser.

Use the browser console to inspect settings and run a sustained benchmark:

```js
cloudFormationTest.settings()
cloudFormationTest.setParameter('windSpeed', 0.75)
cloudFormationTest.startBenchmark()
// After sampling the selected scenario, for example for 60 seconds:
cloudFormationTest.stopBenchmark()
```

The report includes achieved simulation Hz, mean FPS, and p50/p95/p99 frame intervals. CPU timings include time per simulation tick and time per frame to prepare and submit the WebGL draw. WebGPU reports compute and render pass times when timestamp queries are available. GPU frame counters use completed submissions. Software-adapter results are functional checks. Use a hardware-backed browser for throughput measurements. `await cloudFormationTest.snapshot()` returns metadata and interleaved vapour and total cloud. Pass `{ full: true }` to inspect the full cell records. The first four fields are vapour, liquid cloud, ice, and rain. In 3D, the next four are the signed heat anomaly, pressure, X velocity, and Z velocity. Pressure and velocities use `0.5` as neutral. The independent 2D worlds use these slots for local lift, seeded forcing, source phase, and moist-layer offset. GPU snapshots use explicit readback.

## GitHub Pages

Create a GitHub repository for this project and set **Settings → Pages → Source** to **GitHub Actions**. Push to `main` to run the checks and publish `build/site`. Pull requests run the checks. The release packages CSS, JavaScript, shaders, and Wasm under one content-hashed URL, so each page load uses a coherent set of assets.
