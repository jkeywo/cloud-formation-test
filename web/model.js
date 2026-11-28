export const views = ['satellite', 'section'];
export const parameters = {
  windDirection: ['Wind direction', 0, 360, 1, 18, 4, '°'],
  windSpeed: ['Wind speed', 0, 2, .01, .48, .28, ''],
  moisture: ['Moisture input', 0, .025, .0005, .0065, .018, ''],
  mixing: ['Mixing', 0, .3, .005, .035, .025, ''],
  condensation: ['Condensation', 0, 1, .01, .14, .18, ''],
  evaporation: ['Evaporation', 0, 1, .01, .09, .12, ''],
  bandStrength: ['Band strength', 0, 1, .01, .83, null, ''],
  lift: ['Lift', 0, 3, .01, null, 1.65, ''],
  gradient: ['Saturation gradient', 0, .75, .01, null, .70, ''],
  opacity: ['Cloud opacity', .25, 4, .05, 2, 2.25, '×'],
  stability: ['Stability', 0, 1, .01, null, .40, ''],
  cap: ['Cap height', .15, 1, .01, null, .72, ''],
  temperature: ['Temperature offset', -1, 1, .01, null, 0, ''],
  freezing: ['Freezing height', .1, 1, .01, null, .65, ''],
  shear: ['Vertical wind shear', -2, 2, .05, null, .35, ''],
  rain: ['Rain formation', 0, 1, .01, null, .35, ''],
  upperMoisture: ['Layer moisture', 0, .04, .0005, null, 0, ''],
  moistureHeight: ['Moist layer height', .15, .95, .01, null, .65, ''],
  moistureDepth: ['Moist layer thickness', .025, .18, .005, null, .075, ''],
};

export function cleanParameters(view, raw) {
  return Object.fromEntries(Object.entries(parameters).flatMap(([key, schema]) => {
    const [, min, max, step] = schema;
    const fallback = schema[view === 'satellite' ? 4 : 5];
    if (fallback === null) return [];
    const value = Number.isFinite(raw?.[key]) ? Math.min(max, Math.max(min, raw[key])) : fallback;
    return [[key, Number((min + Math.round((value - min) / step) * step).toFixed(5))]];
  }));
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
  cumulus: { title: 'Cumulus', moisture: .024, lift: 1.5, cap: .51, stability: .18,
    gradient: .73, rain: 0, freezing: .9, windSpeed: .05, shear: .04, mixing: .015, upperMoisture: .002, moistureHeight: .32 },
  stratus: { title: 'Stratus', moisture: .013, lift: .23, cap: .25, stability: .94,
    gradient: .70, rain: 0, freezing: .9, shear: .05, upperMoisture: .014, moistureHeight: .23 },
  stratocumulus: { title: 'Stratocumulus', moisture: .014, lift: .62, cap: .31, stability: .68,
    gradient: .72, rain: 0, freezing: .9, windSpeed: .06, shear: .04, upperMoisture: .013, moistureHeight: .28 },
  storm: { title: 'Cumulonimbus', moisture: .025, lift: 2.75, cap: .90, stability: .04,
    gradient: .75, rain: .60, freezing: .59, windSpeed: .05, shear: .50, upperMoisture: .009, moistureHeight: .62 },
  cirrus: { title: 'Cirrus', moisture: 0, lift: 0, cap: .99, stability: .92,
    gradient: .70, rain: 0, freezing: .63, windSpeed: .10, shear: .85, upperMoisture: .035,
    moistureHeight: .86, moistureDepth: .04, evaporation: .2 },
};

export function weatherWorld(dimensions, sky, seed, scenario) {
  const [w, h, d] = dimensions;
  const state = new Float32Array(w * h * d * 8);
  if (!sky) {
    const initial = initialWorld(w, 'satellite', seed);
    for (let i = 0; i < w * h; i++) {
      state[i * 8] = initial.state[i * 2];
      state[i * 8 + 1] = initial.state[i * 2 + 1];
      state[i * 8 + 5] = initial.forcing[i];
    }
    return { state, dimensions };
  }
  const centre = .42 + (seed % 7) * .02;
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    const u = (x + .5) / w;
    const v = (z + .5) / d;
    const patch = smoothNoise(seed, u, v, 8, true);
    const distance = Math.min(Math.abs(u - centre), 1 - Math.abs(u - centre));
    const stormCore = Math.max(0, 1 - distance * 9) ** 1.5 *
      (d === 1 ? 1 : Math.max(0, 1 - Math.abs(v - .5) * 4));
    const forcing = {
      stratus: .79 + .18 * patch,
      stratocumulus: Math.max(.015, (patch - .43) * 1.65) ** 1.35,
      cumulus: .02 + .98 * Math.max(0, Math.cos(u * Math.PI * 8 + patch * .45)) ** 5,
      storm: .025 + stormCore * .975,
      cirrus: .02 + .98 * (Math.max(0, patch - .32) / .68) ** 1.65,
    }[scenario] ?? .16 + .84 * patch ** 1.45;
    for (let y = 0; y < h; y++) {
      const altitude = 1 - y / (h - 1);
      const i = ((z * h + y) * w + x) * 8;
      let vapour = .15 + patch * .24 + .12 * (1 - altitude);
      if (scenario === 'storm') vapour += stormCore * .51 * Math.max(0, 1 - altitude * .35);
      if (scenario === 'cirrus') vapour = .12 + .11 * patch +
        .20 * forcing * Math.max(0, 1 - Math.abs(altitude - .86) * 9);
      if (scenario === 'stratus' || scenario === 'stratocumulus') {
        vapour += .26 * forcing * Math.max(0, 1 - Math.abs(altitude - .25) * 5);
      }
      state[i] = vapour;
      if (!scenario) state[i + 1] = Math.max(0, patch - .50) *
        Math.max(0, 1 - Math.abs(altitude - .43 - .1 * patch) * 7) * 1.3;
      state[i + 5] = Math.min(1, forcing);
    }
  }
  return { state, dimensions };
}

export function weatherTick(p, tick, dimensions, sky, stamps) {
  const angle = p.windDirection * Math.PI / 180;
  return Float32Array.of(...dimensions, Number(sky), stamps, p.windSpeed * Math.cos(angle),
    p.windSpeed * Math.sin(angle), .83 + .17 * Math.sin(tick / 195), p.moisture, p.mixing,
    p.condensation, p.evaporation, sky ? p.lift : p.bandStrength, p.gradient ?? 0, p.moistureDepth ?? .075,
    p.stability ?? 0, p.cap ?? 1, p.temperature ?? 0, p.freezing ?? 1, p.shear ?? 0,
    p.rain ?? 0, p.upperMoisture ?? 0, p.moistureHeight ?? .65, 0);
}
