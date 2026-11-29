struct Cell { water: vec4f, air: vec4f }
struct Configuration { data: array<vec4f, 9> }
@group(0) @binding(0) var<storage, read> previous: array<Cell>;
@group(0) @binding(1) var<storage, read_write> next: array<Cell>;
@group(0) @binding(2) var<uniform> config: Configuration;
@group(0) @binding(3) var<storage, read> oldFrozen: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> nextFrozen: array<vec2f>;

fn p(index: u32) -> f32 { return config.data[index / 4][index % 4]; }
fn unit(value: f32) -> f32 { return clamp(value, 0, 1); }
fn groundHash(x: u32, z: u32, seed: u32) -> f32 {
    var value = (x * 0x9e3779b9u) ^ (z * 0x85ebca6bu) ^ seed;
    value = (value ^ (value >> 16u)) * 0x7feb352du;
    value = (value ^ (value >> 15u)) * 0x846ca68bu;
    return f32((value ^ (value >> 16u)) >> 8u) / 16777216.;
}
fn periodicHash(x: u32, z: u32, seed: u32, period: u32) -> f32 {
    return groundHash(x % period,z % period,seed);
}
fn groundNoise(x: f32, z: f32, seed: u32, period: u32) -> f32 {
    let i = u32(x);
    let j = u32(z);
    let a = smoothstep(0.,1.,x - f32(i));
    let b = smoothstep(0.,1.,z - f32(j));
    return mix(mix(periodicHash(i,j,seed,period),periodicHash(i+1,j,seed,period),a),
        mix(periodicHash(i,j+1,seed,period),periodicHash(i+1,j+1,seed,period),a),b);
}
fn evolvingNoise(x: f32, z: f32, seed: u32, period: u32, time: f32, variation: f32) -> f32 {
    let slice = u32(time);
    let eased = smoothstep(0.,1.,fract(time));
    let base = groundNoise(x,z,seed,period);
    if (time == 0) { return base; }
    var current = base;
    if (slice > 0) { current = groundNoise(x,z,seed ^ (slice * 0x9e3779b9u),period); }
    let next = groundNoise(x,z,seed ^ ((slice + 1u) * 0x9e3779b9u),period);
    return mix(base,mix(current,next,eased),variation);
}
fn horizontalFlux(before: f32, after: f32) -> f32 { return (before + after - 1) * .10; }
fn flux(speed: vec4f, upstream: vec4f, downstream: vec4f) -> vec4f {
    return speed * select(downstream,upstream,speed >= vec4f(0));
}
fn frozenFlux(speed: vec2f, upstream: vec2f, downstream: vec2f) -> vec2f {
    return speed * select(downstream,upstream,speed >= vec2f(0));
}
fn fallSpeed(neighbours: vec2f) -> vec2f {
    return vec2f(.095, .11 + .29 * unit(neighbours.y * 7));
}
fn index(x: i32, y: i32, z: i32, dims: vec3i) -> u32 {
    let row = clamp(y,0,dims.y - 1);
    let layer = z & (dims.z - 1);
    let column = x & (dims.x - 1);
    return u32((layer * dims.y + row) * dims.x + column);
}
fn transmission(level: f32) -> f32 {
    return 1 - (1 - unit(level)) * unit(p(32) / .28);
}

fn verticalFlux(below: Cell, above: Cell, height: f32) -> f32 {
    let inversion = .12 + .88 * transmission((p(16) - height) * 11 + .45);
    let anomaly = (below.air.x + above.air.x) * .5;
    let response = select(1.,1.35,anomaly >= 0) - p(15);
    return clamp(anomaly * response * inversion * .9
        + (below.air.y - above.air.y) * .10 - (below.water.w + above.water.w) * .06, -.14, .14);
}

@compute @workgroup_size(8, 8)
fn tick(@builtin(global_invocation_id) position: vec3u) {
    let dims = vec3i(config.data[0].xyz);
    let xyz = vec3i(position);
    if (any(xyz >= dims)) { return; }
    let x = xyz.x;
    let y = xyz.y;
    let z = xyz.z;
    let altitude = 1 - f32(y) / f32(dims.y - 1);
    let layerStep = 11. / f32(dims.y - 1);
    let inversionLevel = (p(16) - altitude) * 11 + .45;
    let cap = transmission(inversionLevel);
    let inversionHeating = (1 - unit(inversionLevel)) * p(32);
    let saturation = .78 + p(17) * .16 - p(13) * altitude * .73 + inversionHeating;
    let freezingOffset = altitude - p(18) - p(17) * .19 - inversionHeating * .60;
    let i = index(x, y, z, dims);
    let a = previous[i];
    let wi = index(x - 1,y,z,dims);
    let ei = index(x + 1,y,z,dims);
    let ni = index(x,y,z - 1,dims);
    let si = index(x,y,z + 1,dims);
    let west = previous[wi];
    let east = previous[ei];
    let north = previous[ni];
    let south = previous[si];
    let left = west.air;
    let right = east.air;
    let near = north.air;
    let far = south.air;
    let ux = (a.air.z - .5) * 1.30;
    let uz = (a.air.w - .5) * 1.30;
    let bi = index(x, y + 1, z, dims);
    let ai = index(x, y - 1, z, dims);
    let below = previous[bi];
    let above = previous[ai];
    let up = below.water;
    let down = above.water;
    let pulse = unit(1 - abs(fract(1 + p(7) - altitude * .32) - .5) * 2);
    let supply = .12 + .88 * pulse * pulse;
    let buoyancy = (a.air.x * (1.5 - p(15)) * 2.2 + (below.air.y - above.air.y) * .45) * cap - a.water.w * .50;
    let uy = clamp(buoyancy, -.65, .65);
    let wx = abs(ux) * .55;
    let wy = abs(uy) * .62;
    let mixAmount = p(9) * .18;
    let halfLayer = .5 / f32(dims.y - 1);
    let lower = select(0,verticalFlux(below,a,altitude - halfLayer),y < dims.y - 1);
    let upper = select(0,verticalFlux(a,above,altitude + halfLayer),y > 0);
    let drift = vec4f(1,1,1,.65);
    let westFlux = horizontalFlux(left.z,a.air.z);
    let eastFlux = horizontalFlux(a.air.z,right.z);
    let northFlux = horizontalFlux(near.w,a.air.w);
    let southFlux = horizontalFlux(a.air.w,far.w);
    let water = a.water + flux(drift * westFlux,west.water,a.water)
        - flux(drift * eastFlux,a.water,east.water)
        + flux(drift * northFlux,north.water,a.water)
        - flux(drift * southFlux,a.water,south.water)
        + flux(vec4f(vec3f(lower),lower * .65 - .30),up,a.water)
        - flux(vec4f(vec3f(upper),upper * .65 - select(0,.30,y > 0)),a.water,down)
        + vec4f(vec3f(.009 + p(9) * .065),0) *
            (west.water + east.water + north.water + south.water + up + down - 6 * a.water);
    let frozenDrift = vec2f(.85,.95);
    let frozen = oldFrozen[i];
    let belowFrozen = oldFrozen[bi];
    let aboveFrozen = oldFrozen[ai];
    let falling = max(vec2f(0), frozen + frozenFlux(westFlux * frozenDrift, oldFrozen[wi], frozen)
        - frozenFlux(eastFlux * frozenDrift, frozen, oldFrozen[ei])
        + frozenFlux(northFlux * frozenDrift, oldFrozen[ni], frozen)
        - frozenFlux(southFlux * frozenDrift, frozen, oldFrozen[si])
        + frozenFlux(lower * frozenDrift - fallSpeed(frozen + belowFrozen), belowFrozen, frozen)
        - frozenFlux(upper * frozenDrift - select(vec2f(0),fallSpeed(frozen + aboveFrozen),y > 0), frozen, aboveFrozen));
    var vapour = water.x;
    let nxHeat = previous[index(x + select(-1,1,ux < 0),y,z,dims)].air.x;
    let nzHeat = previous[index(x,y,z + select(-1,1,uz < 0),dims)].air.x;
    let nyHeat = select(above.air.x,below.air.x,uy >= 0);
    let heat = a.air.x;
    var localLift = (heat + wx * (nxHeat - heat) + wy * (nyHeat - heat) + abs(uz) * .45 * (nzHeat - heat)
        + mixAmount * (below.air.x + above.air.x - 2 * heat)) * .988;
    if (a.water.y > 0) {
        let aboveAltitude = 1 - f32(max(0,y - 1)) / f32(dims.y - 1);
        let aboveCap = unit(inversionLevel - layerStep);
        let overheadSaturation = clamp(.78 + p(17) * .16 - p(13) * aboveAltitude * .73
            + (1 - aboveCap) * p(32), .09, 1);
        let skyExposure = select(1 - unit((down.y + down.z) * 8),1,y == 0);
        let dryAir = select(1 - unit(down.x / overheadSaturation),1,y == 0);
        localLift -= .020 * unit(a.water.y * 8) * skyExposure * (.18 + .82 * dryAir);
    }
    if (y == dims.y - 1) {
        let u = f32(x) / f32(dims.x);
        let v = f32(z) / f32(dims.z);
        let seed = u32(p(25));
        var heatInput = supply * .68;
        if (p(24) > 0) {
            let warmPatch = evolvingNoise(u * p(31),v * p(31),seed,u32(p(31)),p(34),.28);
            let phase = p(7) + evolvingNoise(u * 6,v * 6,seed ^ 7369u,6u,p(34),.22);
            let thermalPulse = unit(1 - abs(fract(phase) - .5) * 2);
            let hot = unit((warmPatch - .50) * 2.85);
            heatInput += p(24) * (hot * hot * thermalPulse * 2.3 - heatInput);
        }
        localLift += (1 - localLift) * p(12) * .035 * heatInput;
        let wetness = .4 + .6 * evolvingNoise(u * 5,v * 5,seed ^ 19237u,5,p(34),.15);
        let surfaceSaturation = clamp(saturation + localLift * .14, .09, 1);
        vapour += max(0,surfaceSaturation - vapour) * p(8) * wetness * (.35 + heatInput * 1.1);
    }
    let mean = (left.y + right.y + near.y + far.y) * .25;
    let risingBelow = select(0,below.air.x * transmission(inversionLevel + layerStep),y < dims.y - 1);
    let risingAbove = select(0,above.air.x * transmission(inversionLevel - layerStep),y > 0);
    let verticalDivergence = (risingAbove - risingBelow) * (1.5 - p(15));
    let divergence = right.z - left.z + far.w - near.w + verticalDivergence * (.55 * .65);
    let pressure = a.air.y + (.16 * (mean - a.air.y) - divergence * .09 + (.5 - a.air.y) * .006);
    let vx = a.air.z + ((left.y - right.y) * .15 + (.5 - a.air.z) * .012);
    let vz = a.air.w + ((near.y - far.y) * .15 + (.5 - a.air.w) * .012);
    vapour = max(0,vapour);
    var cloud = max(0,water.y);
    var ice = max(0,water.z);
    var rain = max(0,water.w);
    let heatEffect = localLift * .14 - uy * .36 * p(27);
    let liquidSaturation = clamp(saturation + heatEffect, .09, 1);
    let fromFreezing = freezingOffset - heatEffect * .60;
    let cold = unit(fromFreezing * 7);
    let iceSaturation = liquidSaturation * (1 - .18 * cold);
    let liquidExcess = vapour - liquidSaturation;
    let iceExcess = vapour - iceSaturation;
    let toLiquid = max(0, liquidExcess) * p(10) * (1 - cold);
    let toIce = max(0, iceExcess) * p(10) * cold;
    let condensed = toLiquid + toIce;
    vapour -= condensed;
    cloud += toLiquid;
    ice += toIce;
    let freeze = cloud * cold * .075;
    let aboveFreezing = unit(-fromFreezing * 7);
    let melt = ice * aboveFreezing * .035;
    cloud += melt - freeze;
    ice += freeze - melt;
    let lostCloud = min(cloud, max(0, -liquidExcess) * p(11));
    let lostIce = min(ice, max(0, -iceExcess) * p(11) * .55);
    cloud -= lostCloud;
    ice -= lostIce;
    vapour += lostCloud + lostIce;
    localLift += p(26) * .30 * (condensed - lostCloud - lostIce);
    let newRain = max(0, cloud - (.24 - .15 * p(20))) * p(20) * .18;
    let newSnow = max(0, ice - .20) * p(20) * .085;
    cloud -= newRain;
    ice -= newSnow;
    let meltedSnow = falling.x * aboveFreezing * .42;
    let meltedHail = falling.y * aboveFreezing * .012;
    let dry = max(0, iceSaturation - vapour);
    let snowLoss = (falling.x - meltedSnow) * dry * .26;
    let hailLoss = (falling.y - meltedHail) * dry * .032;
    let snow = falling.x + (newSnow - meltedSnow - snowLoss);
    let hail = falling.y - (meltedHail + hailLoss);
    let rainLoss = rain * max(0, liquidSaturation - vapour) * .36;
    rain += newRain + meltedSnow + meltedHail - rainLoss;
    vapour += rainLoss + snowLoss + hailLoss;
    let riming = cold * (1 - cold) * 4 * unit((uy - .09) * 5) * unit(cloud * 6);
    let snowSeeds = snow * riming * .15;
    let frozenRain = rain * riming * .09;
    let accreted = min(cloud, (hail + snowSeeds + frozenRain) * riming * .22);
    let finalWater = vec4f(vapour, cloud - accreted, ice, rain - frozenRain);
    next[i] = Cell(max(vec4f(0),finalWater),
        clamp(vec4f(localLift,pressure,vx,vz),vec4f(-1,0,0,0),vec4f(1)));
    nextFrozen[i] = max(vec2f(0), vec2f(snow - snowSeeds, hail + snowSeeds + frozenRain + accreted));
}
