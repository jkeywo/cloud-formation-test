struct Cell { water: vec4f, air: vec4f }
struct Brush { position: vec4f, effect: vec4f }
struct Configuration { data: array<vec4f, 9> }
@group(0) @binding(0) var<storage, read> previous: array<Cell>;
@group(0) @binding(1) var<storage, read_write> next: array<Cell>;
@group(0) @binding(2) var<storage, read> brushes: array<Brush>;
@group(0) @binding(3) var<uniform> config: Configuration;
// Select the stencil at pipeline creation so unused boundary and transport work is removed.
override worldMode: u32 = 0;

fn p(index: u32) -> f32 { return config.data[index / 4][index % 4]; }
fn unit(value: f32) -> f32 { return clamp(value, 0, 1); }
fn boundWater(value: f32, wrapped: bool) -> f32 { return select(unit(value),max(0,value),wrapped); }
fn groundHash(x: u32, z: u32, seed: u32) -> f32 {
    var value = (x * 0x9e3779b9u) ^ (z * 0x85ebca6bu) ^ seed;
    value = (value ^ (value >> 16u)) * 0x7feb352du;
    value = (value ^ (value >> 15u)) * 0x846ca68bu;
    return f32((value ^ (value >> 16u)) >> 8u) / 16777216.;
}
fn periodicHash(x: u32, z: u32, seed: u32, period: u32) -> f32 {
    if (period > 0) { return groundHash(x % period,z % period,seed); }
    return groundHash(x,z,seed);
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
fn index(x: i32, y: i32, z: i32, dims: vec3i, sky: bool) -> u32 {
    let row = select(y & (dims.y - 1), clamp(y, 0, dims.y - 1), sky);
    let open = worldMode == 3u;
    let layer = select(z & (dims.z - 1),clamp(z,0,dims.z - 1),open);
    let column = select(x & (dims.x - 1),clamp(x,0,dims.x - 1),open);
    return u32((layer * dims.y + row) * dims.x + column);
}
fn verticalFlux(below: Cell, above: Cell, height: f32) -> f32 {
    let inversion = .12 + .88 * unit((p(16) - height) * 11 + .45);
    let anomaly = (below.air.x + above.air.x) * .5 - (.025 + p(24) * .105) * unit(p(12) * .45);
    let response = select(1.,1.35,anomaly >= 0) - p(15);
    return clamp(anomaly * response * inversion * .9
        + (below.air.y - above.air.y) * .10 - (below.water.w + above.water.w) * .06, -.14, .14);
}

@compute @workgroup_size(8, 8)
fn tick(@builtin(global_invocation_id) position: vec3u) {
    let dims = vec3i(config.data[0].xyz);
    let xyz = vec3i(position);
    if (any(xyz >= dims)) { return; }
    let sky = worldMode != 0u;
    let open = worldMode >= 2u;
    let wrapped = worldMode == 2u;
    let sides = worldMode == 3u;
    let x = xyz.x;
    let y = xyz.y;
    let z = xyz.z;
    let altitude = 1 - f32(y) / f32(dims.y - 1);
    let layerStep = 11. / f32(dims.y - 1);
    let scale = vec3f(dims) / vec3f(256, 128, 256);
    let layer = select(0, max(0, 1 - abs(altitude - p(16)) * 8), sky);
    let cap = select(1, unit((p(16) - altitude) * 11 + .45), sky);
    let cold = select(0, unit((altitude - p(18) - p(17) * .19) * 7), sky);
    let i = index(x, y, z, dims, sky);
    let a = previous[i];
    let edgeX = x == 0 || x == dims.x - 1;
    let edgeZ = open && (z == 0 || z == dims.z - 1);
    let edge = sides && (edgeX || edgeZ);
    let inwardX = select(select(0.,-1.,x == dims.x - 1),1.,x == 0);
    let inwardZ = select(select(0.,-1.,z == dims.z - 1),1.,z == 0);
    let west = previous[index(x - 1,y,z,dims,sky)];
    let east = previous[index(x + 1,y,z,dims,sky)];
    let north = previous[index(x,y,z - 1,dims,sky)];
    let south = previous[index(x,y,z + 1,dims,sky)];
    let left = west.air;
    let right = east.air;
    let near = north.air;
    let far = south.air;
    let ux = select(clamp((p(5) + select(0, p(19) * altitude, sky)) * scale.x, -.8, .8),
        (a.air.z - .5) * 1.30, open);
    let uz = select(0,(a.air.w - .5) * 1.30,open);
    let inflow = select(0,max(0,inwardX * p(5)) + max(0,inwardZ * p(6)),sides);
    let nx = previous[index(x + select(-1, 1, ux < 0), y, z, dims, sky)].water;
    let nz = previous[index(x, y, z + select(-1, 1, uz < 0), dims, sky)].water;
    let below = previous[index(x, y + 1, z, dims, sky)];
    let above = previous[index(x, y - 1, z, dims, sky)];
    let up = below.water;
    let down = above.water;
    let forcing = a.air.y;
    let pulse = unit(1 - abs(fract(1 + p(7) + select(a.air.z,0,open) - select(0, altitude * .32, sky)) - .5) * 2);
    let supply = .12 + .88 * pulse * pulse;
    let thermal = max(0, a.water.x - .32) * (1 - p(15)) * (.45 + forcing) * 1.8;
    let lift = (p(12) * forcing * (.95 - .40 * altitude) * (.24 + .70 * pulse) + thermal + a.air.x * 2) * cap
        - (a.water.w * .55 + p(23) * (1 - forcing) * 3);
    let buoyancy = (a.air.x * (1.5 - p(15)) * 2.2 + (below.air.y - above.air.y) * .45) * cap - a.water.w * .50;
    let uy = clamp(select(select(-p(6) * scale.x, lift * scale.y, sky),buoyancy,open), -.65, .65);
    let ny = select(down, up, uy >= 0);
    let wx = abs(ux) * .55;
    let wy = abs(uy) * .62;
    let mixAmount = p(9) * .18;
    var water = a.water + wx * (nx - a.water) + wy * (ny - a.water) + abs(uz) * .45 * (nz - a.water)
        + mixAmount * (up + down - 2 * a.water);
    if (wrapped) {
        let halfLayer = .5 / f32(dims.y - 1);
        let lower = select(0,verticalFlux(below,a,altitude - halfLayer),y < dims.y - 1);
        let upper = select(0,verticalFlux(a,above,altitude + halfLayer),y > 0);
        let drift = vec4f(1,1,1,.65);
        water = a.water + flux(drift * horizontalFlux(left.z,a.air.z),west.water,a.water)
            - flux(drift * horizontalFlux(a.air.z,right.z),a.water,east.water)
            + flux(drift * horizontalFlux(near.w,a.air.w),north.water,a.water)
            - flux(drift * horizontalFlux(a.air.w,far.w),a.water,south.water)
            + flux(vec4f(vec3f(lower),lower * .65 - .30),up,a.water)
            - flux(vec4f(vec3f(upper),upper * .65 - select(0,.30,y > 0)),a.water,down)
            + vec4f(vec3f(.009 + p(9) * .065),0) *
                (west.water + east.water + north.water + south.water + up + down - 6 * a.water);
    }
    let ground = unit(1 - altitude * 9);
    var vapour = water.x;
    if (!open) { vapour += p(8) * select(forcing * forcing * p(12), ground * (.015 + .985 * forcing), sky) * supply; }
    if (edge && inflow > 0) {
        let along = select(f32(x) / f32(dims.x - 1), f32(z) / f32(dims.z - 1),
            abs(inwardX * p(5)) >= abs(inwardZ * p(6)));
        var centreHeight = p(22);
        var wet = 1.;
        if (p(28) > 0 || p(30) > 0) {
            let seed = u32(p(25));
            let variation = evolvingNoise(along * 7, 1 + altitude * 4 + supply * .55, seed ^ 4321u, 0,p(34),.35);
            wet += p(28) * (unit((variation - .30) * 2.6) - 1);
            centreHeight += p(30) * (evolvingNoise(along * 5, 2 + supply * .35, seed ^ 1409u,0,p(34),.35) - .5);
        }
        if (p(29) < 1) {
            let offset = (along - .5) / (p(29) * .5);
            let plume = unit(1 - offset * offset);
            wet *= plume * plume;
        }
        let layerThickness = max(p(14), .7 / f32(dims.y - 1));
        let layerFeed = unit(1 - abs(altitude - centreHeight) / layerThickness);
        let moistAir = .15 + p(8) * 24 * max(0, 1 - altitude * p(26)) + layerFeed * p(21) * 24;
        let incoming = unit(.15 + (moistAir - .15) * wet);
        vapour += unit(inflow * .6) * (incoming - vapour);
    }
    let moistHeight = p(22) + (a.air.w - .5) * .18;
    if (sky && !open) { vapour += p(21) * unit(1 - abs(altitude - moistHeight) / p(14)) * forcing * supply; }
    let exchange = select(p(23) * (.35 + .65 * (1 - forcing)) * (1 + a.water.w),0,wrapped);
    vapour -= exchange * max(0, vapour - .16);
    var localLift = a.air.x * .965;
    var pressure = a.air.y;
    var vx = a.air.z;
    var vz = a.air.w;
    if (open) {
        let nxHeat = previous[index(x + select(-1,1,ux < 0),y,z,dims,sky)].air.x;
        let nzHeat = previous[index(x,y,z + select(-1,1,uz < 0),dims,sky)].air.x;
        let nyHeat = select(above.air.x,below.air.x,uy >= 0);
        let heat = a.air.x;
        localLift = (heat + wx * (nxHeat - heat) + wy * (nyHeat - heat) + abs(uz) * .45 * (nzHeat - heat)
            + mixAmount * (below.air.x + above.air.x - 2 * heat)) * .988;
        if (y == dims.y - 1) {
            let u = f32(x) / f32(select(dims.x - 1,dims.x,wrapped));
            let v = f32(z) / f32(select(dims.z - 1,dims.z,wrapped));
            let seed = u32(p(25));
            var heatInput = supply * select(.45 + .55 * abs(2 * u - 1) * abs(2 * v - 1),.68,wrapped);
            if (p(24) > 0) {
                let warmPatch = evolvingNoise(u * p(31),v * p(31),seed,select(0u,u32(p(31)),wrapped),p(34),.28);
                let phase = p(7) + evolvingNoise(u * 6,v * 6,seed ^ 7369u,select(0u,6u,wrapped),p(34),.22);
                let thermalPulse = unit(1 - abs(fract(phase) - .5) * 2);
                let hot = unit((warmPatch - .50) * 2.85);
                let inland = select(unit(min(min(u,1 - u),min(v,1 - v)) * 9),1,wrapped);
                heatInput += p(24) * (hot * hot * thermalPulse * inland * 2.3 - heatInput);
            }
            localLift += (1 - localLift) * p(12) * .035 * heatInput;
            if (wrapped) {
                let wetness = .4 + .6 * evolvingNoise(u * 5,v * 5,seed ^ 19237u,5,p(34),.15);
                vapour += max(0,1 - vapour) * p(8) * wetness * (.35 + heatInput * 1.1);
            }
        }
        let mean = (left.y + right.y + near.y + far.y) * .25;
        let risingBelow = select(0,below.air.x * unit((p(16) - altitude) * 11 + .45 + layerStep),y < dims.y - 1);
        let risingAbove = select(0,above.air.x * unit((p(16) - altitude) * 11 + .45 - layerStep),y > 0);
        let verticalDivergence = (risingAbove - risingBelow) * (1.5 - p(15));
        let divergence = right.z - left.z + far.w - near.w + p(27) * verticalDivergence * .65;
        pressure += .16 * (mean - pressure) - divergence * .09 + (.5 - pressure) * .006;
        if (inflow > 0) { pressure += (.5 + unit(inflow) * .26 * supply - pressure) * .10; }
        vx += (left.y - right.y) * .15 + (.5 - vx) * .012;
        vz += (near.y - far.y) * .15 + (.5 - vz) * .012;
        if (edge) {
            let baseWind = vec2f(p(5), p(6));
            let windSpeed = length(baseWind);
            let requestedWind = windSpeed * max(0, 1 + p(19) * altitude);
            let excessWind = max(0, requestedWind - .75);
            let speed = min(.75, requestedWind) + .15 * excessWind / (.15 + excessWind);
            let wind = baseWind * (speed / max(.001, windSpeed));
            if (edgeX) { vx += (.5 + wind.x * .45 - vx) * .11; }
            if (edgeZ) { vz += (.5 + wind.y * .45 - vz) * .11; }
        }
    }
    for (var j = 0u; j < u32(p(4)) && (!open || edge); j++) {
        let b = brushes[j];
        var delta = abs((vec3f(xyz) + .5) / vec3f(dims) - b.position.xyz);
        delta.x = select(min(delta.x,1 - delta.x),delta.x,open);
        delta.y = select(min(delta.y, 1 - delta.y), delta.y, sky);
        delta.z = select(0, delta.z, open);
        let radius = b.position.w;
        let depth = select(radius, b.effect.x, b.effect.x > 0);
        let dimensions = select(vec3f(radius, radius, depth), vec3f(radius, depth, radius), b.effect.w != 0);
        if (any(delta >= dimensions)) { continue; }
        let scaled = delta / dimensions;
        let falloff = unit(1 - (scaled.x * scaled.x + scaled.y * scaled.y + scaled.z * scaled.z));
        if (open && (b.effect.z == 2 || b.effect.z == 4)) {
            pressure += falloff * b.effect.y * select(-1.,1.,b.effect.z == 2);
        }
        else if (open && b.effect.z == 3) {
            vx += inwardX * falloff * b.effect.y;
            vz += inwardZ * falloff * b.effect.y;
        }
        else if (b.effect.z == 2) { localLift += falloff * b.effect.y; }
        else { vapour += falloff * b.effect.y * select(1.0, -1.0, b.effect.z == 1); }
    }
    vapour = boundWater(vapour * select(.9985,1,wrapped),wrapped);
    var cloud = boundWater(water.y,wrapped);
    var ice = boundWater(water.z,wrapped);
    var rain = select(select(0, unit(a.water.w + wx * (nx.w - a.water.w) + .64 * (down.w - a.water.w)), sky),max(0,water.w),wrapped);
    if (open && sky && a.water.y > 0) {
        let aboveAltitude = 1 - f32(max(0,y - 1)) / f32(dims.y - 1);
        let aboveCap = unit((p(16) - altitude) * 11 + .45 - layerStep);
        let overheadSaturation = clamp(.78 + p(17) * .16 - p(13) * aboveAltitude * .73
            + (1 - aboveCap) * p(32) + unit(1 - aboveAltitude * 9) * .19, .09, 1);
        let skyExposure = select(1 - unit((down.y + down.z) * 8),1,y == 0);
        let dryAir = select(1 - unit(down.x / overheadSaturation),1,y == 0);
        localLift -= .020 * unit(a.water.y * 8) * skyExposure * (.18 + .82 * dryAir);
    }
    let inversionWarmth = select(.17,p(32),open);
    let liquidSaturation = select(.68 - p(12) * forcing * .30,clamp(.78 + p(17) * .16 +
        select(0,localLift * .14 - max(0,uy) * .36 * p(27),open) - p(13) * altitude * .73
        - select(layer * .19 * p(15),0,open) + (1 - cap) * inversionWarmth + ground * .19, .09, 1),sky);
    let iceSaturation = liquidSaturation * select(1.,1 - .18 * cold,open);
    let cloudLayer = select(1.,unit((altitude - p(35)) * 24),open && sky);
    let liquidExcess = vapour - liquidSaturation;
    let iceExcess = vapour - iceSaturation;
    let toLiquid = max(0, liquidExcess) * p(10) * cloudLayer * (1 - cold);
    let toIce = max(0, iceExcess) * p(10) * cloudLayer * cold;
    let condensed = toLiquid + toIce;
    vapour -= condensed;
    cloud += toLiquid;
    ice += toIce;
    let freeze = cloud * cold * .075;
    let aboveFreezing = select(1 - cold,unit((p(18) + p(17) * .19 - altitude) * 7),open);
    let melt = ice * aboveFreezing * .035;
    cloud += melt - freeze;
    ice += freeze - melt;
    let warmLayerTop = .095 + .162 * (1 - p(15));
    let warmAir = select(0, unit((warmLayerTop - altitude) * 17), sky && !wrapped);
    let warmDrying = warmAir * (cloud + ice) * .42;
    let drying = max(0, -liquidExcess) * p(11) + warmDrying;
    let retainedCloud = cloud * cloudLayer;
    let retainedIce = ice * cloudLayer;
    let dryCloud = min(retainedCloud, drying);
    let lostCloud = cloud - retainedCloud + dryCloud;
    let iceDrying = select(drying - dryCloud,max(0, -iceExcess) * p(11) + warmDrying,open);
    let lostIce = ice - retainedIce + min(retainedIce, iceDrying * .55);
    cloud -= lostCloud;
    ice -= lostIce;
    vapour += lostCloud + lostIce;
    if (open) { localLift += p(27) * .30 * (condensed - lostCloud - lostIce); }
    let precip = select(0, max(0, cloud - (.24 - .15 * p(20))) * p(20) * .18, sky);
    let icePrecip = select(0,max(0,ice - .20) * p(20) * .075,wrapped);
    let rainLoss = min(rain, max(0, liquidSaturation - vapour) * .07);
    rain = (rain + precip + icePrecip - rainLoss) * select(1, .68, !wrapped && y == dims.y - 1);
    let retained = select(1,1 - max(0,-inwardX * ux) * .38 - max(0,-inwardZ * uz) * .38,sides);
    let finalWater = vec4f(vapour + rainLoss, (cloud - precip) * (1 - exchange * .8),
        (ice - icePrecip) * (1 - exchange * .45), rain) * retained;
    next[i] = Cell(select(clamp(finalWater,vec4f(0),vec4f(1)),max(vec4f(0),finalWater),wrapped),
        clamp(vec4f(localLift * retained,pressure,vx,vz),vec4f(select(0.,-1.,open),0,0,0),vec4f(1)));
}
