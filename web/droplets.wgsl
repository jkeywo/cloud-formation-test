// Cell lanes are liquid mass, vapour, accumulated drainage and ambient cloud influence.
@group(0) @binding(0) var<storage, read> previous: array<vec4u>;
@group(0) @binding(1) var<storage, read_write> next: array<vec4u>;
@group(0) @binding(2) var<uniform> config: array<vec4u, 4>;

fn hash(input: u32) -> u32 {
    var value = (input ^ (input >> 16u)) * 0x7feb352du;
    value = (value ^ (value >> 15u)) * 0x846ca68bu;
    return value ^ (value >> 16u);
}

fn transfer(difference: i32, rate: u32) -> u32 {
    if (rate == 0u || difference == 0) { return 0u; }
    return max(1u, u32(abs(difference)) * rate / 1000u);
}

fn equilibrate(index: u32, timeKey: u32) -> vec4u {
    let row = index / config[0].x;
    let saturation = 970 + i32(250u * row / (config[0].y - 1u));
    var cell = previous[index];
    let humidity = i32(config[1].y) + (i32(config[1].x) - i32(config[1].y)) * i32(cell.w) / 100;
    let ambientVapour = saturation * humidity / 100;
    var vapour = i32(cell.y);
    let difference = ambientVapour - vapour;
    vapour += sign(difference) * i32(transfer(difference, config[3].x));
    let excess = vapour - saturation;
    let activates = excess >= 12 && hash(timeKey ^ (index * 4u + 1u)) % 5000u < config[2].x;
    if (excess > 0 && (cell.x > 0u || activates)) {
        let mass = transfer(excess, config[2].y);
        cell.x += mass;
        vapour -= i32(mass);
    } else if (excess < 0 && cell.x > 0u) {
        let mass = min(cell.x, transfer(excess, config[2].z));
        cell.x -= mass;
        vapour += i32(mass);
    }
    cell.y = u32(vapour);
    return cell;
}

fn interacting(first: u32, second: u32, index: u32, horizontal: bool, timeKey: u32) -> vec4u {
    var a = equilibrate(first, timeKey);
    var b = equilibrate(second, timeKey);
    let change = (i32(a.y) - i32(b.y)) / 14;
    a.y = u32(i32(a.y) - change);
    b.y = u32(i32(b.y) + change);
    let roll = hash(timeKey ^ (first * 4u + 1u) ^ 0x68bc21ebu);
    var forward: bool;
    var backward: bool;
    if (horizontal) {
        let moved = (roll >> 1u) % 100u < config[1].w;
        forward = a.x > 0u && (roll & 1u) == 0u && moved;
        backward = b.x > 0u && (roll & 1u) == 1u && moved;
    } else {
        let air = i32(config[1].z * (a.w + b.w) / 200u);
        forward = a.x > 0u && i32(roll % 100u) < i32(min(98u, 3u + a.x / 5u)) - air;
        backward = b.x > 0u && i32((roll >> 8u) % 100u) < air - i32(min(98u, 3u + b.x / 5u));
    }
    let sticks = (roll >> 16u) % 100u < config[2].w;
    if (forward && (b.x == 0u || sticks)) {
        b.x += a.x;
        a.x = 0u;
    } else if (backward && (a.x == 0u || sticks)) {
        a.x += b.x;
        b.x = 0u;
    }
    return select(b, a, first == index);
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
    var outcome: vec4u;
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
        outcome.z += outcome.x;
        outcome.x = 0u;
    }
    next[index] = outcome;
}
