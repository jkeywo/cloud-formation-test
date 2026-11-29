export const dropletSizes = new Map([[64, 40], [96, 60], [144, 90], [192, 120]]);
export const rainMass = 120;
export const dropletStride = 6;
const [liquid, vapour, rain, cloud, ice, snow] = [0, 1, 2, 3, 4, 5];
const header = 16, layerStride = 4;
export const dropletConfigBytes = (header + Math.max(...dropletSizes.values()) * layerStride) * 4;

export const dropletParameters = {
  humidity: ['In-cloud humidity', 88, 115],
  subcloud: ['Below-cloud humidity', 30, 100],
  temperature: ['Surface air temperature', -24, 25, '°C'],
  cooling: ['Surface cooling', 0, 12, '°C'],
  updraft: ['Updraft strength', 0, 70],
  turbulence: ['Turbulent stirring', 0, 100],
  nuclei: ['Nucleating particles', 0, 100],
  condensation: ['Condensation and deposition', 0, 100],
  evaporation: ['Evaporation and sublimation', 0, 100],
  coalescence: ['Collision sticking probability', 0, 100],
  supply: ['Vapour exchange', 0, 100],
};

export const dropletScenarios = {
  rain: { title: 'Warm rain', temperature: 12, cooling: 0, humidity: 107, subcloud: 91, updraft: 18, turbulence: 55,
    nuclei: 26, condensation: 52, evaporation: 18, coalescence: 82, supply: 55 },
  suspended: { title: 'Suspended cloud', temperature: 12, cooling: 0, humidity: 102, subcloud: 74, updraft: 55, turbulence: 38,
    nuclei: 37, condensation: 24, evaporation: 45, coalescence: 3, supply: 28 },
  virga: { title: 'Virga', temperature: 12, cooling: 0, humidity: 107, subcloud: 30, updraft: 18, turbulence: 55,
    nuclei: 26, condensation: 52, evaporation: 100, coalescence: 82, supply: 55 },
  snow: { title: 'Snow', temperature: -5, cooling: 0, humidity: 101, subcloud: 91, updraft: 9, turbulence: 58,
    nuclei: 30, condensation: 64, evaporation: 36, coalescence: 76, supply: 64 },
  fog: { title: 'Fog', temperature: 12, cooling: 2, humidity: 93, subcloud: 92, updraft: 0, turbulence: 12,
    nuclei: 85, condensation: 24, evaporation: 78, coalescence: 0, supply: 7 },
};

export function cleanDropletParameters(raw) {
  return Object.fromEntries(Object.entries(dropletParameters).map(([key, [, low, high]]) => [
    key, Number.isFinite(raw?.[key]) ? Math.max(low, Math.min(high, Math.round(raw[key]))) : dropletScenarios.rain[key],
  ]));
}

function hash(value) {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

const divide = (number, divisor) => Math.trunc(number / divisor);
const humidityAt = (cloud, humidity, subcloud) => subcloud + divide((humidity - subcloud) * cloud, 100);

// Use a Magnus curve for the temperature response, anchored to the original warm profile.
function waterSaturation(temperature) {
  return Math.exp(17.62 * temperature / (243.12 + temperature));
}

export function dropletAirLayers(height, parameters) {
  return Array.from({ length: height }, (_, row) => {
    const altitude = 1 - row / (height - 1);
    const reference = 12 - 8 * altitude;
    const ambient = (parameters.temperature ?? 12) - 8 * altitude;
    const surfaceInfluence = Math.max(0, 1 - altitude / .25);
    const temperature = ambient - (parameters.cooling ?? 0) * surfaceInfluence;
    const scale = (970 + divide(250 * row, height - 1)) / waterSaturation(reference);
    const water = Math.round(scale * waterSaturation(temperature));
    const frozen = temperature < 0 ? Math.round(scale * Math.exp(22.46 * temperature / (272.62 + temperature))) : water;
    return { ambient: Math.round(scale * waterSaturation(ambient)), water, frozen, temperature: Math.round(temperature * 10) };
  });
}

export function dropletWorld(width, height, seed, parameters) {
  const state = new Uint32Array(width * height * dropletStride);
  const layers = dropletAirLayers(height, parameters);
  const phase = hash(seed) / 4294967296 * 2 * Math.PI;
  for (let x = 0; x < width; x++) {
    const angle = x / width * 2 * Math.PI;
    const centre = .32 + .044 * Math.sin(angle * 2 + phase) + .018 * Math.cos(angle * 3 - phase);
    for (let y = 0; y < height; y++) {
      const cell = y * width + x, index = cell * dropletStride;
      const influence = Math.round(100 * Math.max(0, Math.min(1, (0.32 - Math.abs(y / (height - 1) - centre)) / .14)));
      const layer = layers[y];
      const target = divide(layer.ambient * humidityAt(influence, parameters.humidity, parameters.subcloud), 100);
      const random = hash(seed ^ (cell * 4 + 1));
      const isIce = layer.temperature <= -50;
      const mass = target > (isIce ? layer.frozen : layer.water) && influence >= 85 && random % 400 < parameters.nuclei
        ? 6 + ((random >>> 16) % 22) : 0;
      state.set([isIce ? 0 : mass, target - mass, 0, influence, isIce ? mass : 0, 0], index);
    }
  }
  return state;
}

// WebGPU uses the same integer cell layout and rules in droplets.wgsl.
export function dropletConfig(width, height, tick, seed, p) {
  const config = new Uint32Array(header + height * layerStride);
  config.set([width, height, tick, seed, p.humidity, p.subcloud, p.updraft, p.turbulence,
    p.nuclei, p.condensation, p.evaporation, p.coalescence, p.supply]);
  for (const [y, layer] of dropletAirLayers(height, p).entries()) {
    config.set([layer.ambient, layer.water, layer.frozen, layer.temperature], header + y * layerStride);
  }
  return config;
}

function transfer(difference, rate) {
  if (!rate || !difference) return 0;
  return Math.max(1, divide(difference * rate, 1000));
}

function fallSpeed(water, frozen) {
  const mass = water + frozen;
  return frozen > 0 && frozen >= water ? Math.min(70, 3 + divide(mass, 9)) : Math.min(98, 3 + divide(mass, 5));
}

export function stepDroplets(previous, next, config) {
  const [width, height, tick, seed, humidity, subcloud, updraft, turbulence,
    nuclei, condensation, evaporation, coalescence, supply] = config;
  const timeKey = seed ^ Math.imul(tick + 1, 0x9e3779b9);
  for (let i = 0; i < previous.length; i += dropletStride) {
    const cell = i / dropletStride;
    const layer = header + divide(cell, width) * layerStride;
    const waterSaturation = config[layer + 1], iceSaturation = config[layer + 2], temperature = config[layer + 3] | 0;
    const influence = previous[i + cloud];
    let water = previous[i + liquid], frozen = previous[i + ice], gas = previous[i + vapour];
    const target = divide(config[layer] * humidityAt(influence, humidity, subcloud), 100);
    const roll = hash(timeKey ^ (cell * 4 + 1));
    const exchange = Math.abs(target - gas) * supply;
    // Round fractions stochastically so weak vapour exchange does not add a full unit every tick.
    gas += Math.sign(target - gas) * (divide(exchange, 1000) + Number((roll >>> 12) % 1000 < exchange % 1000));
    const activates = roll % 5000 < nuclei;
    if (temperature > 0 && frozen) {
      const melted = Math.min(frozen, Math.max(1, divide(frozen * Math.min(100, temperature), 100)));
      frozen -= melted;
      water += melted;
    } else if (temperature <= -50 && water && (frozen || (roll >>> 16) % 1000 < nuclei)) {
      frozen += water;
      water = 0;
    }
    if (temperature <= 0 && (frozen || (temperature <= -50 && activates && gas - iceSaturation >= 12))) {
      const excessIce = gas - iceSaturation;
      const deposition = excessIce > 0 ? transfer(excessIce, condensation)
        : -Math.min(frozen, transfer(-excessIce, evaporation));
      frozen += deposition;
      gas -= deposition;
    }
    const excess = gas - waterSaturation;
    if (excess > 0 && (water || (!frozen && excess >= 12 && activates))) {
      const condensed = transfer(excess, condensation);
      water += condensed;
      gas -= condensed;
    } else if (excess < 0 && water) {
      const evaporated = Math.min(water, transfer(-excess, evaporation));
      water -= evaporated;
      gas += evaporated;
    }
    next[i + liquid] = water;
    next[i + vapour] = gas;
    next[i + rain] = previous[i + rain];
    next[i + cloud] = influence;
    next[i + ice] = frozen;
    next[i + snow] = previous[i + snow];
  }

  const horizontal = tick % 3 === 2;
  const parity = horizontal ? divide(tick, 3) % 2 : tick % 3;
  // Disjoint pairs give each droplet at most one move or collision per tick.
  for (let y = 0; y < height; y++) {
    if (!horizontal && (y % 2 !== parity || y + 1 === height)) continue;
    for (let x = horizontal ? parity : 0; x < width; x += horizontal ? 2 : 1) {
      const first = y * width + x;
      const a = first * dropletStride;
      const b = (horizontal ? y * width + (x + 1) % width : first + width) * dropletStride;
      const change = divide(next[a + vapour] - next[b + vapour], 14);
      next[a + vapour] -= change;
      next[b + vapour] += change;
      const left = next[a + liquid] + next[a + ice], right = next[b + liquid] + next[b + ice];
      if (!left && !right) continue;
      const roll = hash(timeKey ^ (first * 4 + 1) ^ 0x68bc21eb);
      let forward, backward;
      if (horizontal) {
        forward = left > 0 && (roll & 1) === 0 && ((roll >>> 1) % 100 < turbulence);
        backward = right > 0 && (roll & 1) === 1 && ((roll >>> 1) % 100 < turbulence);
      } else {
        const air = divide(updraft * (next[a + cloud] + next[b + cloud]), 200);
        forward = left > 0 && (roll % 100 < fallSpeed(next[a + liquid], next[a + ice]) - air);
        backward = right > 0 && ((roll >>> 8) % 100 < air - fallSpeed(next[b + liquid], next[b + ice]));
      }
      const sticks = (roll >>> 16) % 100 < coalescence;
      if (forward && (!right || sticks)) {
        move(a, b);
      } else if (backward && (!left || sticks)) {
        move(b, a);
      }
    }
  }
  const floor = (height - 1) * width;
  for (let cell = floor; cell < floor + width; cell++) {
    const i = cell * dropletStride;
    const water = next[i + liquid], frozen = next[i + ice];
    const roll = hash(timeKey ^ (cell * 4 + 1) ^ 0x35207ead);
    if (roll % 100 < fallSpeed(water, frozen)) {
      next[i + rain] += water;
      next[i + snow] += frozen;
      next[i + liquid] = next[i + ice] = 0;
    }
  }

  function move(from, to) {
    next[to + liquid] += next[from + liquid];
    next[to + ice] += next[from + ice];
    next[from + liquid] = next[from + ice] = 0;
  }
}

export function createDropletCpu(initial) {
  let previous = initial, next = new Uint32Array(initial.length);
  return {
    async step(config) {
      stepDroplets(previous, next, config);
      [previous, next] = [next, previous];
      return previous;
    },
    destroy() {},
  };
}
