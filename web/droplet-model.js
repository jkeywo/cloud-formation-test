export const dropletSizes = new Map([[64, 40], [96, 60], [144, 90], [192, 120]]);
export const rainMass = 120;

export const dropletParameters = {
  humidity: ['In-cloud humidity', 88, 115],
  subcloud: ['Below-cloud humidity', 30, 100],
  updraft: ['Updraft strength', 0, 70],
  turbulence: ['Turbulent stirring', 0, 100],
  nuclei: ['Condensation nuclei', 0, 100],
  condensation: ['Condensation rate', 0, 100],
  evaporation: ['Droplet evaporation rate', 0, 100],
  coalescence: ['Coalescence probability', 0, 100],
  supply: ['Vapour exchange', 0, 100],
};

export const dropletScenarios = {
  rain: { title: 'Warm rain', humidity: 107, subcloud: 91, updraft: 18, turbulence: 55,
    nuclei: 26, condensation: 52, evaporation: 18, coalescence: 82, supply: 55 },
  suspended: { title: 'Suspended cloud', humidity: 102, subcloud: 74, updraft: 55, turbulence: 38,
    nuclei: 37, condensation: 24, evaporation: 45, coalescence: 3, supply: 28 },
  virga: { title: 'Virga', humidity: 107, subcloud: 30, updraft: 18, turbulence: 55,
    nuclei: 26, condensation: 52, evaporation: 100, coalescence: 82, supply: 55 },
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
export const saturationAt = (row, height) => 970 + divide(250 * row, height - 1);
const humidityAt = (cloud, humidity, subcloud) => subcloud + divide((humidity - subcloud) * cloud, 100);

export function dropletWorld(width, height, seed, parameters) {
  const state = new Uint32Array(width * height * 4);
  const phase = hash(seed) / 4294967296 * 2 * Math.PI;
  for (let x = 0; x < width; x++) {
    const angle = x / width * 2 * Math.PI;
    const centre = .32 + .044 * Math.sin(angle * 2 + phase) + .018 * Math.cos(angle * 3 - phase);
    for (let y = 0; y < height; y++) {
      const index = (y * width + x) * 4;
      const cloud = Math.round(100 * Math.max(0, Math.min(1, (0.32 - Math.abs(y / (height - 1) - centre)) / .14)));
      const saturation = saturationAt(y, height);
      const target = divide(saturation * humidityAt(cloud, parameters.humidity, parameters.subcloud), 100);
      const random = hash(seed ^ (index + 1));
      const mass = target > saturation && cloud >= 85 && random % 400 < parameters.nuclei
        ? 6 + ((random >>> 16) % 22) : 0;
      state.set([mass, target - mass, 0, cloud], index);
    }
  }
  return state;
}

// WebGPU uses the same integer cell layout and rules in droplets.wgsl.
export function dropletConfig(width, height, tick, seed, p) {
  return Uint32Array.of(width, height, tick, seed, p.humidity, p.subcloud, p.updraft, p.turbulence,
    p.nuclei, p.condensation, p.evaporation, p.coalescence, p.supply, 0, 0, 0);
}

function transfer(difference, rate) {
  if (!rate || !difference) return 0;
  return Math.max(1, divide(difference * rate, 1000));
}

export function stepDroplets(previous, next, config) {
  const [width, height, tick, seed, humidity, subcloud, updraft, turbulence,
    nuclei, condensation, evaporation, coalescence, supply] = config;
  const timeKey = seed ^ Math.imul(tick + 1, 0x9e3779b9);
  for (let i = 0; i < previous.length; i += 4) {
    const row = divide(i >>> 2, width);
    const saturation = saturationAt(row, height), cloud = previous[i + 3];
    let mass = previous[i], vapour = previous[i + 1];
    const target = divide(saturation * humidityAt(cloud, humidity, subcloud), 100);
    vapour += Math.sign(target - vapour) * transfer(Math.abs(target - vapour), supply);
    const excess = vapour - saturation;
    if (excess > 0 && (mass || (excess >= 12 && hash(timeKey ^ (i + 1)) % 5000 < nuclei))) {
      const condensed = transfer(excess, condensation);
      mass += condensed;
      vapour -= condensed;
    } else if (excess < 0 && mass) {
      const evaporated = Math.min(mass, transfer(-excess, evaporation));
      mass -= evaporated;
      vapour += evaporated;
    }
    next[i] = mass;
    next[i + 1] = vapour;
    next[i + 2] = previous[i + 2];
    next[i + 3] = cloud;
  }

  const horizontal = tick % 3 === 2;
  const parity = horizontal ? divide(tick, 3) % 2 : tick % 3;
  // Disjoint pairs give each droplet at most one move or collision per tick.
  for (let y = 0; y < height; y++) {
    if (!horizontal && (y % 2 !== parity || y + 1 === height)) continue;
    for (let x = horizontal ? parity : 0; x < width; x += horizontal ? 2 : 1) {
      const a = (y * width + x) * 4;
      const b = horizontal ? (y * width + (x + 1) % width) * 4 : a + width * 4;
      const change = divide(next[a + 1] - next[b + 1], 14);
      next[a + 1] -= change;
      next[b + 1] += change;
      const left = next[a], right = next[b];
      if (!left && !right) continue;
      const roll = hash(timeKey ^ (a + 1) ^ 0x68bc21eb);
      let forward, backward;
      if (horizontal) {
        forward = left > 0 && (roll & 1) === 0 && ((roll >>> 1) % 100 < turbulence);
        backward = right > 0 && (roll & 1) === 1 && ((roll >>> 1) % 100 < turbulence);
      } else {
        const air = divide(updraft * (next[a + 3] + next[b + 3]), 200);
        forward = left > 0 && (roll % 100 < Math.min(98, 3 + divide(left, 5)) - air);
        backward = right > 0 && ((roll >>> 8) % 100 < air - Math.min(98, 3 + divide(right, 5)));
      }
      const sticks = (roll >>> 16) % 100 < coalescence;
      if (forward && (!right || sticks)) {
        next[b] += left;
        next[a] = 0;
      } else if (backward && (!left || sticks)) {
        next[a] += right;
        next[b] = 0;
      }
    }
  }
  const floor = (height - 1) * width * 4;
  for (let i = floor; i < next.length; i += 4) {
    next[i + 2] += next[i];
    next[i] = 0;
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
