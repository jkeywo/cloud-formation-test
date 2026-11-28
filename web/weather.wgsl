struct Cell { water: vec4f, air: vec4f }
struct Brush { position: vec4f, effect: vec4f }
struct Configuration { data: array<vec4f, 6> }
@group(0) @binding(0) var<storage, read> previous: array<Cell>;
@group(0) @binding(1) var<storage, read_write> next: array<Cell>;
@group(0) @binding(2) var<storage, read> brushes: array<Brush>;
@group(0) @binding(3) var<uniform> config: Configuration;

fn p(index: u32) -> f32 { return config.data[index / 4][index % 4]; }
fn unit(value: f32) -> f32 { return clamp(value, 0, 1); }
fn index(x: i32, y: i32, z: i32, dims: vec3i, sky: bool) -> u32 {
    let row = select(y & (dims.y - 1), clamp(y, 0, dims.y - 1), sky);
    return u32(((z & (dims.z - 1)) * dims.y + row) * dims.x + (x & (dims.x - 1)));
}

@compute @workgroup_size(8, 8)
fn tick(@builtin(global_invocation_id) position: vec3u) {
    let dims = vec3i(config.data[0].xyz);
    let xyz = vec3i(position);
    if (any(xyz >= dims)) { return; }
    let sky = p(3) != 0;
    let x = xyz.x;
    let y = xyz.y;
    let z = xyz.z;
    let altitude = 1 - f32(y) / f32(dims.y - 1);
    let scale = vec3f(dims) / vec3f(256, 128, 256);
    let layer = select(0, max(0, 1 - abs(altitude - p(16)) * 8), sky);
    let cap = select(1, unit((p(16) - altitude) * 11 + .45), sky);
    let ux = clamp((p(5) + select(0, p(19) * altitude, sky)) * scale.x, -.8, .8);
    let uz = select(0, clamp(p(6) * scale.z, -.2, .2), dims.z > 1);
    let cold = select(0, unit((altitude - p(18) - p(17) * .19) * 7), sky);
    let i = index(x, y, z, dims, sky);
    let a = previous[i];
    let nx = previous[index(x + select(-1, 1, ux < 0), y, z, dims, sky)].water;
    let nz = previous[index(x, y, z + select(-1, 1, uz < 0), dims, sky)].water;
    let up = previous[index(x, y + 1, z, dims, sky)].water;
    let down = previous[index(x, y - 1, z, dims, sky)].water;
    let forcing = a.air.y;
    let pulse = unit(1 - abs(fract(1 + p(7) + a.air.z - select(0, altitude * .32, sky)) - .5) * 2);
    let supply = .12 + .88 * pulse * pulse;
    let thermal = max(0, a.water.x - .32) * (1 - p(15)) * (.45 + forcing) * 1.8;
    let lift = (p(12) * forcing * (.95 - .40 * altitude) * (.24 + .70 * pulse) + thermal + a.air.x * 2) * cap
        - (a.water.w * .55 + p(23) * (1 - forcing) * 3);
    let uy = clamp(select(-p(6) * scale.x, lift * scale.y, sky), -.65, .65);
    let ny = select(down, up, uy >= 0);
    let wx = abs(ux) * .55;
    let wy = abs(uy) * .62;
    let mixAmount = p(9) * .18;
    let water = a.water + wx * (nx - a.water) + wy * (ny - a.water) + abs(uz) * (nz - a.water)
        + mixAmount * (up + down - 2 * a.water);
    let ground = unit(1 - altitude * 9);
    var vapour = water.x + p(8) * select(forcing * forcing * p(12), ground * (.015 + .985 * forcing), sky) * supply;
    let moistHeight = p(22) + (a.air.w - .5) * .18;
    if (sky) { vapour += p(21) * unit(1 - abs(altitude - moistHeight) / p(14)) * forcing * supply; }
    let exchange = p(23) * (.35 + .65 * (1 - forcing)) * (1 + a.water.w);
    vapour -= exchange * max(0, vapour - .16);
    var localLift = a.air.x * .965;
    for (var j = 0u; j < u32(p(4)); j++) {
        let b = brushes[j];
        var delta = abs((vec3f(xyz) + .5) / vec3f(dims) - b.position.xyz);
        delta.x = min(delta.x, 1 - delta.x);
        delta.y = select(min(delta.y, 1 - delta.y), delta.y, sky);
        delta.z = select(0, min(delta.z, 1 - delta.z), dims.z > 1);
        let radius = b.position.w;
        let depth = select(radius, b.effect.x, b.effect.x > 0);
        let dimensions = select(vec3f(radius, radius, depth), vec3f(radius, depth, radius), b.effect.w != 0);
        if (any(delta >= dimensions)) { continue; }
        let scaled = delta / dimensions;
        let falloff = unit(1 - (scaled.x * scaled.x + scaled.y * scaled.y + scaled.z * scaled.z));
        if (b.effect.z == 2) { localLift += falloff * b.effect.y; }
        else { vapour += falloff * b.effect.y * select(1.0, -1.0, b.effect.z == 1); }
    }
    vapour = unit(vapour * .9985);
    var cloud = unit(water.y);
    var ice = unit(water.z);
    var rain = select(0, unit(a.water.w + wx * (nx.w - a.water.w) + .64 * (down.w - a.water.w)), sky);
    let saturation = select(.68 - p(12) * forcing * .30,
        clamp(.78 + p(17) * .16 - p(13) * altitude * .73 - layer * .19 * p(15) + (1 - cap) * .17 + ground * .19, .09, 1), sky);
    let excess = vapour - saturation;
    let condensed = max(0, excess) * p(10);
    vapour -= condensed;
    cloud += condensed * (1 - cold);
    ice += condensed * cold;
    let freeze = cloud * cold * .075;
    let melt = ice * (1 - cold) * .035;
    cloud += melt - freeze;
    ice += freeze - melt;
    let cloudBase = .095 + .18 * (1 - p(15)) * (1 - p(20) * .5);
    let warmAir = select(0, unit((cloudBase - altitude) * 17), sky);
    let drying = max(0, -excess) * p(11) + warmAir * (cloud + ice) * .42;
    let lostCloud = min(cloud, drying);
    let lostIce = min(ice, (drying - lostCloud) * .55);
    cloud -= lostCloud;
    ice -= lostIce;
    vapour += lostCloud + lostIce;
    let precip = select(0, max(0, cloud - (.24 - .15 * p(20))) * p(20) * .18, sky);
    let rainLoss = min(rain, max(0, saturation - vapour) * .07);
    rain = (rain + precip - rainLoss) * select(1, .68, y == dims.y - 1);
    next[i] = Cell(clamp(vec4f(vapour + rainLoss, (cloud - precip) * (1 - exchange * .8),
        ice * (1 - exchange * .45), rain), vec4f(0), vec4f(1)),
        vec4f(unit(localLift), forcing, a.air.zw));
}
