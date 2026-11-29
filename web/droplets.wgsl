struct Cell { liquid: u32, vapour: u32, rain: u32, cloud: u32, ice: u32, snow: u32 }
@group(0) @binding(0) var<storage, read> previous: array<Cell>;
@group(0) @binding(1) var<storage, read_write> next: array<Cell>;
// Four header vectors followed by the temperature and saturation profile for up to 120 rows.
@group(0) @binding(2) var<uniform> config: array<vec4u, 124>;

fn hash(input: u32) -> u32 {
    var value = (input ^ (input >> 16u)) * 0x7feb352du;
    value = (value ^ (value >> 15u)) * 0x846ca68bu;
    return value ^ (value >> 16u);
}

fn transfer(difference: i32, rate: u32) -> u32 {
    if (rate == 0u || difference == 0) { return 0u; }
    return max(1u, u32(abs(difference)) * rate / 1000u);
}

fn fallSpeed(water: u32, frozen: u32) -> i32 {
    let mass = water + frozen;
    return i32(select(min(98u, 3u + mass / 5u), min(70u, 3u + mass / 9u), frozen > 0u && frozen >= water));
}

fn equilibrate(index: u32, timeKey: u32) -> Cell {
    let row = index / config[0].x;
    let layer = config[4u + row];
    let waterSaturation = i32(layer.y);
    let iceSaturation = i32(layer.z);
    let temperature = bitcast<i32>(layer.w);
    var cell = previous[index];
    let humidity = i32(config[1].y) + (i32(config[1].x) - i32(config[1].y)) * i32(cell.cloud) / 100;
    let ambientVapour = i32(layer.x) * humidity / 100;
    var vapour = i32(cell.vapour);
    let difference = ambientVapour - vapour;
    let roll = hash(timeKey ^ (index * 4u + 1u));
    let exchange = u32(abs(difference)) * config[3].x;
    let fraction = select(0u, 1u, (roll >> 12u) % 1000u < exchange % 1000u);
    vapour += sign(difference) * i32(exchange / 1000u + fraction);
    let activates = roll % 5000u < config[2].x;
    if (temperature > 0 && cell.ice > 0u) {
        let melted = min(cell.ice, max(1u, cell.ice * u32(min(100, temperature)) / 100u));
        cell.ice -= melted;
        cell.liquid += melted;
    } else if (temperature <= -50 && cell.liquid > 0u &&
        (cell.ice > 0u || (roll >> 16u) % 1000u < config[2].x)) {
        cell.ice += cell.liquid;
        cell.liquid = 0u;
    }
    if (temperature <= 0 && (cell.ice > 0u || (temperature <= -50 && activates && vapour - iceSaturation >= 12))) {
        let excessIce = vapour - iceSaturation;
        if (excessIce > 0) {
            let deposited = transfer(excessIce, config[2].y);
            cell.ice += deposited;
            vapour -= i32(deposited);
        } else {
            let sublimated = min(cell.ice, transfer(excessIce, config[2].z));
            cell.ice -= sublimated;
            vapour += i32(sublimated);
        }
    }
    let excess = vapour - waterSaturation;
    if (excess > 0 && (cell.liquid > 0u || (cell.ice == 0u && excess >= 12 && activates))) {
        let mass = transfer(excess, config[2].y);
        cell.liquid += mass;
        vapour -= i32(mass);
    } else if (excess < 0 && cell.liquid > 0u) {
        let mass = min(cell.liquid, transfer(excess, config[2].z));
        cell.liquid -= mass;
        vapour += i32(mass);
    }
    cell.vapour = u32(vapour);
    return cell;
}

fn interacting(first: u32, second: u32, index: u32, horizontal: bool, timeKey: u32) -> Cell {
    var a = equilibrate(first, timeKey);
    var b = equilibrate(second, timeKey);
    let change = (i32(a.vapour) - i32(b.vapour)) / 14;
    a.vapour = u32(i32(a.vapour) - change);
    b.vapour = u32(i32(b.vapour) + change);
    let aMass = a.liquid + a.ice;
    let bMass = b.liquid + b.ice;
    let roll = hash(timeKey ^ (first * 4u + 1u) ^ 0x68bc21ebu);
    var forward: bool;
    var backward: bool;
    if (horizontal) {
        let moved = (roll >> 1u) % 100u < config[1].w;
        forward = aMass > 0u && (roll & 1u) == 0u && moved;
        backward = bMass > 0u && (roll & 1u) == 1u && moved;
    } else {
        let air = i32(config[1].z * (a.cloud + b.cloud) / 200u);
        forward = aMass > 0u && i32(roll % 100u) < fallSpeed(a.liquid, a.ice) - air;
        backward = bMass > 0u && i32((roll >> 8u) % 100u) < air - fallSpeed(b.liquid, b.ice);
    }
    let sticks = (roll >> 16u) % 100u < config[2].w;
    if (forward && (bMass == 0u || sticks)) {
        b.liquid += a.liquid;
        b.ice += a.ice;
        a.liquid = 0u;
        a.ice = 0u;
    } else if (backward && (aMass == 0u || sticks)) {
        a.liquid += b.liquid;
        a.ice += b.ice;
        b.liquid = 0u;
        b.ice = 0u;
    }
    if (first == index) { return a; }
    return b;
}

@compute @workgroup_size(8, 8)
fn advance(@builtin(global_invocation_id) cell: vec3u) {
    let width = config[0].x;
    let height = config[0].y;
    if (cell.x >= width || cell.y >= height) { return; }
    let tick = config[0].z;
    let timeKey = config[0].w ^ ((tick + 1u) * 0x9e3779b9u);
    let index = cell.y * width + cell.x;
    let phase = tick % 3u;
    var outcome: Cell;
    if (phase == 2u) {
        let parity = (tick / 3u) % 2u;
        let x = select((cell.x + width - 1u) % width, cell.x, cell.x % 2u == parity);
        outcome = interacting(cell.y * width + x, cell.y * width + (x + 1u) % width, index, true, timeKey);
    } else {
        let firstRow = i32(cell.y) - select(1, 0, cell.y % 2u == phase);
        if (firstRow < 0 || firstRow + 1 >= i32(height)) {
            outcome = equilibrate(index, timeKey);
        } else {
            let first = u32(firstRow) * width + cell.x;
            outcome = interacting(first, first + width, index, false, timeKey);
        }
    }
    if (cell.y == height - 1u) {
        let roll = hash(timeKey ^ (index * 4u + 1u) ^ 0x35207eadu);
        if (i32(roll % 100u) < fallSpeed(outcome.liquid, outcome.ice)) {
            outcome.rain += outcome.liquid;
            outcome.snow += outcome.ice;
            outcome.liquid = 0u;
            outcome.ice = 0u;
        }
    }
    next[index] = outcome;
}
