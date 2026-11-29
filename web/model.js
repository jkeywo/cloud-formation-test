export const weatherParameterCount = 36;
export const weatherCellStride = 10;
// Minimum, maximum, increment, default and display unit.
export const parameters = {
  moisture: [0, .025, .0005, .018, ''],
  mixing: [0, .3, .005, .025, ''],
  condensation: [0, 1, .01, .18, ''],
  evaporation: [0, 1, .01, .12, ''],
  lift: [0, 3, .01, 1.65, ''],
  gradient: [0, .75, .01, .70, ''],
  opacity: [.25, 4, .05, 2.25, '×'],
  stability: [0, 1, .01, .40, ''],
  cap: [.15, 1, .01, .72, ''],
  temperature: [-1, 1, .01, 0, ''],
  freezing: [.1, 1, .01, .65, ''],
  rain: [0, 1, .01, .45, ''],
  moistureHeight: [.15, .95, .01, .65, ''],
  moistureDepth: [.025, .18, .005, .075, ''],
  sourceCycle: [2, 30, 1, 8, ' s'],
  thermalVariation: [0, 1, .05, 0, ''],
  convectionFeedback: [0, 1, .05, .55, ''],
  thermalScale: [3, 12, 1, 9, ''],
  inversionStrength: [0, .45, .005, .28, ''],
  boundaryHumidity: [0, 1, .01, .25, ''],
  freeHumidity: [0, 1, .01, .34, ''],
  layerHumidity: [0, 1.10, .01, 0, ''],
  layerVariation: [0, .5, .01, .13, ''],
  latentHeat: [0, 1, .05, .55, ''],
};

export const independentSettings = ['mixing', 'condensation', 'evaporation', 'rain',
  'convectionFeedback', 'latentHeat', 'opacity'];

export function cleanParameters(raw) {
  return Object.fromEntries(Object.entries(parameters).map(([key, [min, max, step, fallback]]) => {
    const value = raw?.[key] ?? (key === 'latentHeat' ? raw?.convectionFeedback : undefined);
    const bounded = Math.min(max, Math.max(min, Number.isFinite(value) ? value : fallback));
    return [key, Number((min + Math.round((bounded - min) / step) * step).toFixed(5))];
  }));
}

export const scenarios = {
  cumulus: { title: 'Cumulus', moisture: .003, lift: .79, cap: .70, stability: .61,
    gradient: .65, temperature: .22, freezing: .94, sourceCycle: 11, thermalVariation: 1,
    thermalScale: 9, inversionStrength: .395, boundaryHumidity: .37, freeHumidity: .23 },
  stratus: { title: 'Stratus', moisture: .0025, lift: .38, cap: .37, stability: .92,
    freezing: 1, sourceCycle: 18, thermalVariation: .10, inversionStrength: .36,
    boundaryHumidity: .46, freeHumidity: .86, layerHumidity: 1.08, layerVariation: .04,
    moistureHeight: .37, moistureDepth: .11 },
  stratocumulus: { title: 'Stratocumulus', moisture: .002, lift: .39, cap: .38, stability: .57,
    gradient: .72, temperature: -.10, freezing: .90, sourceCycle: 12, thermalVariation: .50,
    thermalScale: 7, inversionStrength: .29, boundaryHumidity: .34, freeHumidity: .27,
    layerHumidity: 1.08, moistureHeight: .38, moistureDepth: .07 },
  storm: { title: 'Cumulonimbus', moisture: .019, lift: 1.50, cap: .90, stability: .29,
    gradient: .74, temperature: .04, freezing: .80, sourceCycle: 14, thermalVariation: .85,
    thermalScale: 5, boundaryHumidity: .46, freeHumidity: .18 },
  sunshower: { title: 'Sunshower', moisture: .023, lift: .95, cap: .72, stability: .42,
    gradient: .74, temperature: .18, freezing: .98, sourceCycle: 14, thermalVariation: 1,
    thermalScale: 6, boundaryHumidity: .53, freeHumidity: .32 },
  snow: { title: 'Snow showers', moisture: .0025, lift: .16, cap: .62, stability: .92,
    temperature: -.98, freezing: .10, sourceCycle: 18, thermalVariation: .10, inversionStrength: .12,
    boundaryHumidity: .95, freeHumidity: .80, layerHumidity: 1.10, layerVariation: .04,
    moistureHeight: .40, moistureDepth: .16 },
  hail: { title: 'Hailstorm', moisture: .019, lift: 1.65, cap: .90, stability: .24,
    gradient: .74, temperature: .04, freezing: .80, sourceCycle: 14, thermalVariation: .85,
    thermalScale: 5, boundaryHumidity: .46, freeHumidity: .18 },
  cirrus: { title: 'Cirrus', moisture: 0, lift: .08, cap: .92, stability: .92, temperature: -.08,
    freezing: .62, sourceCycle: 10, thermalVariation: .35, thermalScale: 7, boundaryHumidity: .19,
    freeHumidity: .72, layerHumidity: .87, layerVariation: .50, moistureHeight: .85, moistureDepth: .18 },
};

function smoothNoise(seed, x, y, frequency) {
  const column = Math.floor(x * frequency);
  const row = Math.floor(y * frequency);
  function corner(dx, dy) {
    const ix = (column + dx) & (frequency - 1);
    const iy = (row + dy) & (frequency - 1);
    let hash = seed ^ Math.imul(ix + 1, 0x9e3779b9) ^ Math.imul(iy + 1, 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
    return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
  }
  const u = x * frequency - column;
  const v = y * frequency - row;
  const a = u * u * (3 - 2 * u);
  const b = v * v * (3 - 2 * v);
  const upper = corner(0, 0) * (1 - a) + corner(1, 0) * a;
  const lower = corner(0, 1) * (1 - a) + corner(1, 1) * a;
  return upper * (1 - b) + lower * b;
}

export function weatherWorld(dimensions, seed, profile, destination, stride = weatherCellStride) {
  const [w, h, d] = dimensions;
  const state = destination ? destination.fill(0) : new Float32Array(w * h * d * stride);
  const column = Array.from({ length: h }, (_, y) => {
    const altitude = 1 - y / (h - 1);
    const belowInversion = Math.max(0, Math.min(1, (profile.cap - altitude) * 11 + .45));
    const saturation = Math.max(.09, Math.min(1, .78 + profile.temperature * .16 - profile.gradient * altitude * .73
      + (1 - belowInversion) * profile.inversionStrength));
    const background = profile.freeHumidity + (profile.boundaryHumidity - profile.freeHumidity) * belowInversion;
    const moistLayer = Math.max(0, 1 - Math.abs(altitude - profile.moistureHeight) / profile.moistureDepth);
    return { saturation, background, moistLayer };
  });
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    const patch = smoothNoise(seed, x / w, z / d, 8);
    const layerPatch = smoothNoise(seed ^ 871, x / w, z / d, 4);
    for (let y = 0; y < h; y++) {
      const i = ((z * h + y) * w + x) * stride;
      const { saturation, background, moistLayer } = column[y];
      const humidity = profile.layerHumidity > 0
        ? background + moistLayer * (profile.layerHumidity - background + profile.layerVariation * (layerPatch - .5))
        : background;
      state[i] = saturation * Math.max(0, humidity + .035 * (patch - .5));
      state[i + 5] = state[i + 6] = state[i + 7] = .5;
    }
  }
  return { state, dimensions };
}

export function weatherTick(p, dimensions, seed, cycle) {
  // These parameter indices are shared by native, Wasm and WebGPU.
  return Float32Array.of(...dimensions, 1, 0, 0, 0, cycle % 1, p.moisture, p.mixing,
    p.condensation, p.evaporation, p.lift, p.gradient, 0, p.stability, p.cap, p.temperature,
    p.freezing, 0, p.rain, 0, 0, 0, p.thermalVariation, (seed ^ (seed >>> 24)) & 0xffffff,
    p.latentHeat, p.convectionFeedback, 0, 0, 0, p.thermalScale, p.inversionStrength, 1, cycle / 3, 0);
}
