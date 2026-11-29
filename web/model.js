export const views = ['satellite', 'section'];
export const weatherParameterCount = 36;
// Minimum, maximum, increment, satellite default, section default, display unit.
export const parameters = {
  windDirection: [0, 360, 1, 18, 4, '°'],
  windSpeed: [0, 2, .01, .48, .28, ''],
  moisture: [0, .025, .0005, .0065, .018, ''],
  mixing: [0, .3, .005, .035, .025, ''],
  condensation: [0, 1, .01, .14, .18, ''],
  evaporation: [0, 1, .01, .09, .12, ''],
  bandStrength: [0, 1, .01, .83, null, ''],
  lift: [0, 3, .01, null, 1.65, ''],
  gradient: [0, .75, .01, null, .70, ''],
  opacity: [.25, 4, .05, 2, 2.25, '×'],
  stability: [0, 1, .01, null, .40, ''],
  cap: [.15, 1, .01, null, .72, ''],
  temperature: [-1, 1, .01, null, 0, ''],
  freezing: [.1, 1, .01, null, .65, ''],
  shear: [-2, 2, .05, null, .35, ''],
  rain: [0, 1, .01, null, .35, ''],
  upperMoisture: [0, .04, .0005, null, 0, ''],
  moistureHeight: [.15, .95, .01, null, .65, ''],
  moistureDepth: [.025, .18, .005, null, .075, ''],
  sourceCycle: [2, 30, 1, 8, 8, ' s'],
  drying: [0, .04, .001, .004, .006, ''],
  thermalVariation: [0, 1, .05, null, 0, ''],
  moistureFalloff: [.6, 2, .05, null, .6, ''],
  convectionFeedback: [0, 1, .05, null, 0, ''],
  inletVariation: [0, 1, .05, null, 0, ''],
  inletWidth: [.15, 1, .05, null, 1, ''],
  inletRipple: [0, .15, .005, null, 0, ''],
  thermalScale: [3, 12, 1, null, 9, ''],
  inversionCooling: [0, .3, .01, null, 0, ''],
  capCooling: [0, .5, .005, null, 0, ''],
  cloudBase: [.025, .8, .005, null, .045, ''],
};

export function cleanParameters(view, raw, volumeMode) {
  function clean(key, value, fallback) {
    const [min, max, step] = parameters[key];
    const bounded = Math.min(max, Math.max(min, Number.isFinite(value) ? value : fallback));
    return Number((min + Math.round((bounded - min) / step) * step).toFixed(5));
  }
  const values = Object.fromEntries(Object.entries(parameters).flatMap(([key, schema]) => {
    if (key === 'capCooling' || key === 'cloudBase') return [];
    const fallback = schema[view === 'satellite' ? 3 : 4];
    if (fallback === null) return [];
    return [[key, clean(key, raw?.[key], fallback)]];
  }));
  if (volumeMode || (view === 'section' && (Number.isFinite(raw?.capCooling) || Number.isFinite(raw?.cloudBase)))) {
    // Adopt existing preset and saved-slot values the first time these controls are used.
    values.capCooling = clean('capCooling', raw?.capCooling, values.inversionCooling + .19 * values.stability);
    const mixedLayerTop = .14 + .08 * (1 - values.stability) - .09 * values.rain + .05 * values.temperature;
    const inversionInfluence = Math.min(1, Math.max(0, (values.inversionCooling - .10) * 8));
    const wrappedBase = mixedLayerTop + Math.max(0, values.cap - .13 - mixedLayerTop) * inversionInfluence;
    values.cloudBase = clean('cloudBase', raw?.cloudBase, volumeMode === 'wrapped' ? wrappedBase : .045);
  }
  return values;
}

function smoothNoise(seed, x, y, frequency, wrapY) {
  const column = Math.floor(x * frequency);
  const row = Math.floor(y * frequency);
  function corner(dx, dy) {
    const ix = (column + dx) & (frequency - 1);
    const iy = wrapY ? (row + dy) & (frequency - 1) : row + dy;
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

export function initialWorld(size, view, seed) {
  const state = new Float32Array(size * size * 2);
  const forcing = new Float32Array(size * size);
  const satellite = view === 'satellite';
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cell = y * size + x;
      const large = smoothNoise(seed, u, v, 8, satellite);
      const fine = smoothNoise(seed ^ 575, u, v, 32, satellite);
      const detail = smoothNoise(seed ^ 3291, u, v, 128, satellite);
      const noise = large * .65 + fine * .25 + detail * .10;
      const wave = Math.sin(2 * Math.PI * (u + v * 2 + large * .48 + (seed % 113) / 113));
      const patch = smoothNoise(seed, u, .21, 8, false);
      forcing[cell] = satellite
        ? (.22 + .78 * (.5 + .5 * wave) ** 2) * (.35 + .65 * noise)
        : .12 + .88 * patch ** 1.7;
      state[cell * 2] = satellite
        ? .18 + .72 * (noise * .72 + forcing[cell] * .28)
        : .09 + noise * .43 + v * .12;
      const deck = satellite ? .6 : .6 + .36 * Math.abs(v - .45);
      state[cell * 2 + 1] = Math.max(0, noise * .72 + forcing[cell] * .28 - deck) * 1.35;
    }
  }
  return { state, forcing };
}

export const scenarios = {
  cumulus: { title: 'Cumulus', moisture: .025, lift: 2.25, cap: .56, stability: .14,
    gradient: .75, rain: .04, freezing: .94, windSpeed: .19, shear: .11, mixing: .025, sourceCycle: 7, drying: .010 },
  stratus: { title: 'Stratus', moisture: 0, lift: .19, cap: .34, stability: .94, temperature: .05,
    gradient: .70, rain: .02, freezing: .9, shear: .05, upperMoisture: .025, moistureHeight: .31,
    moistureDepth: .045, sourceCycle: 18, drying: .004 },
  stratocumulus: { title: 'Stratocumulus', moisture: .014, lift: .62, cap: .31, stability: .68,
    gradient: .72, rain: .04, freezing: .9, windSpeed: .16, shear: .09, upperMoisture: .026, moistureHeight: .28,
    moistureDepth: .055, sourceCycle: 12, drying: .006 },
  storm: { title: 'Cumulonimbus', moisture: .025, lift: 2.75, cap: .90, stability: .04,
    gradient: .75, rain: .72, freezing: .56, windSpeed: .08, shear: .70, upperMoisture: .005, moistureHeight: .70,
    sourceCycle: 13, drying: .005 },
  cirrus: { title: 'Cirrus', moisture: 0, lift: 0, cap: .99, stability: .92,
    gradient: .70, rain: 0, freezing: .63, windSpeed: .34, shear: 1.4, upperMoisture: .04,
    moistureHeight: .86, moistureDepth: .035, evaporation: .18, sourceCycle: 10, drying: .007 },
};

export function scenarioParameters(name, volume, wrapped = false) {
  const recipe = scenarios[name];
  if (!volume) return recipe;
  if (wrapped) {
    const waterCycle = {
      cumulus: { moisture: .0055, lift: 2.45, cap: .52, stability: .24, thermalVariation: 1,
        thermalScale: 8, temperature: -.05, convectionFeedback: .35, rain: .35, sourceCycle: 9, opacity: 3.1 },
      stratus: { moisture: .011, lift: .83, cap: .36, stability: .56, thermalVariation: .08,
        inversionCooling: .23, temperature: -.03, convectionFeedback: .15, rain: .20, sourceCycle: 18, opacity: 2.3 },
      stratocumulus: { moisture: .0075, lift: 1.54, cap: .32, stability: .48, thermalVariation: .77,
        thermalScale: 7, inversionCooling: .10, temperature: -.1, convectionFeedback: .35, rain: .18, opacity: 2.7 },
      storm: { moisture: .017, lift: 3, cap: .86, stability: .15, thermalVariation: .95,
        thermalScale: 4, temperature: -.14, convectionFeedback: .55, rain: .85, opacity: 2.65 },
      cirrus: { moisture: .006, lift: 2.15, cap: .91, thermalVariation: .94, thermalScale: 7,
        freezing: .69, rain: .85, temperature: -.03, convectionFeedback: .32, opacity: 1.1 },
    };
    return { ...recipe, ...waterCycle[name] };
  }
  const boundary = {
    cumulus: { moisture: .0225, upperMoisture: .005, moistureHeight: .15, moistureDepth: .08, drying: .002,
      lift: 2.8, thermalVariation: 1, sourceCycle: 7, windSpeed: 1.05, shear: .04,
      cap: .56, temperature: -.05, opacity: 3.5, moistureFalloff: 1.30, convectionFeedback: 1, evaporation: .20 },
    stratus: { moisture: .009, lift: .10, stability: .97, cap: .37, windDirection: 0, windSpeed: .96,
      shear: .03, upperMoisture: .031, moistureHeight: .34, moistureDepth: .055, inletVariation: .10, inletRipple: .02,
      drying: .002, opacity: 2.65, rain: 0 },
    stratocumulus: { moisture: .025, lift: 2.8, cap: .42, stability: .18, thermalVariation: 1,
      thermalScale: 9, convectionFeedback: 1, windDirection: 0, windSpeed: 1.05, shear: .08,
      upperMoisture: .006, moistureHeight: .15, moistureDepth: .08, moistureFalloff: 1.25,
      inversionCooling: .03, temperature: -.17, drying: .001, opacity: 3, rain: 0, sourceCycle: 7 },
    storm: { moisture: .024, lift: 3, thermalVariation: .68, thermalScale: 4, convectionFeedback: .95,
      cap: .83, temperature: -.14, windDirection: 0, windSpeed: .50, shear: 1.55,
      inletWidth: .43, upperMoisture: .012, moistureHeight: .17, moistureDepth: .14,
      moistureFalloff: 1.25, drying: .002, opacity: 3.2 },
    cirrus: { windDirection: 0, windSpeed: 1.25, shear: .74, upperMoisture: .033,
      inletVariation: .95, inletRipple: .05, inletWidth: .90,
      moistureHeight: .84, moistureDepth: .035, evaporation: .23, drying: .009, opacity: .90 },
  };
  return { ...recipe, windSpeed: Math.max(.72, recipe.windSpeed ?? .72), ...boundary[name] };
}

export function weatherWorld(dimensions, sky, seed, scenario, wrapped = false) {
  const [w, h, d] = dimensions;
  const state = new Float32Array(w * h * d * 8);
  if (!sky) {
    const initial = initialWorld(w, 'satellite', seed);
    for (let i = 0; i < w * h; i++) {
      state[i * 8] = initial.state[i * 2];
      state[i * 8 + 1] = initial.state[i * 2 + 1];
      state[i * 8 + 5] = initial.forcing[i];
      state[i * 8 + 6] = initial.state[i * 2];
    }
    return { state, dimensions };
  }
  if (d > 1) {
    for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
      const patch = smoothNoise(seed, x / w, z / d, 8, true);
      for (let y = 0; y < h; y++) {
        const i = ((z * h + y) * w + x) * 8;
        state[i] = wrapped ? .055 + .025 * patch + .08 * y / (h - 1) : .22 + .065 * patch + .10 * y / (h - 1);
        state[i + 5] = state[i + 6] = state[i + 7] = .5;
      }
    }
    return { state, dimensions };
  }
  const centre = .42 + (seed % 7) * .02;
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    const u = (x + .5) / w;
    const v = (z + .5) / d;
    const patch = smoothNoise(seed, u, v, 8, true);
    const stormCore = Math.max(0, 1 - Math.hypot((u - centre) * 5.8, d === 1 ? 0 : (v - .5) * 5.2)) ** 1.2;
    const thermalCells = smoothNoise(seed ^ 935, u, v, 8, true);
    const iceStreaks = d === 1 ? patch : smoothNoise(seed ^ 543, u, v * 4 + u * .5, 2, true);
    const forcing = {
      stratus: .79 + .18 * patch,
      stratocumulus: Math.max(.02, (patch - .36) * 1.75) ** .95,
      cumulus: .025 + .975 * Math.min(1, Math.max(0, (thermalCells - .46) * 2.4)) ** 1.85,
      storm: .025 + stormCore * .975,
      cirrus: .01 + .99 * Math.min(1, Math.max(0, (iceStreaks - .44) * 2.5)) ** 1.8,
    }[scenario] ?? .16 + .84 * patch ** 1.45;
    for (let y = 0; y < h; y++) {
      const altitude = 1 - y / (h - 1);
      const i = ((z * h + y) * w + x) * 8;
      let vapour = .15 + patch * .24 + .12 * (1 - altitude);
      if (scenario === 'storm') vapour += stormCore * .53 * Math.max(0, 1 - altitude * .58);
      if (scenario === 'cirrus') vapour = .12 + .11 * patch +
        .20 * forcing * Math.max(0, 1 - Math.abs(altitude - .86) * 9);
      if (scenario === 'stratus' || scenario === 'stratocumulus') {
        vapour += .26 * forcing * Math.max(0, 1 - Math.abs(altitude - .25) * 5);
      }
      state[i] = vapour;
      if (!scenario) state[i + 1] = Math.max(0, patch - .50) *
        Math.max(0, 1 - Math.abs(altitude - .43 - .1 * patch) * 7) * 1.3;
      state[i + 5] = Math.min(1, forcing);
      state[i + 6] = scenario === 'stratus' ? patch * .25 :
        scenario === 'storm' ? .15 + thermalCells * .32 : thermalCells;
      state[i + 7] = scenario === 'cirrus' ? .10 + .80 * smoothNoise(seed ^ 257, u, v * 2, 4, true)
        : scenario === 'stratocumulus' ? .35 + .30 * thermalCells : .5;
    }
  }
  return { state, dimensions };
}

export function weatherTick(p, tick, dimensions, sky, stamps, seed = 1, wrapped = false, cycle = tick / (60 * p.sourceCycle)) {
  const angle = p.windDirection * Math.PI / 180;
  return Float32Array.of(...dimensions, Number(sky), stamps, p.windSpeed * Math.cos(angle),
    p.windSpeed * Math.sin(angle), cycle % 1, p.moisture, p.mixing,
    p.condensation, p.evaporation, sky ? p.lift : p.bandStrength, p.gradient ?? 0, p.moistureDepth ?? .075,
    p.stability ?? 0, p.cap ?? 1, p.temperature ?? 0, p.freezing ?? 1, p.shear ?? 0,
    p.rain ?? 0, p.upperMoisture ?? 0, p.moistureHeight ?? .65, p.drying,
    p.thermalVariation ?? 0, (seed ^ (seed >>> 24)) & 0xffffff, p.moistureFalloff ?? .6, p.convectionFeedback ?? 0,
    p.inletVariation ?? 0, p.inletWidth ?? 1, p.inletRipple ?? 0, p.thermalScale ?? 9,
    p.capCooling ?? 0, Number(wrapped), cycle / 3, p.cloudBase ?? .045);
}
