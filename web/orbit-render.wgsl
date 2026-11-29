struct Camera { eye: vec4f, right: vec4f, up: vec4f, flags: vec4f, sun: vec4f }
@group(0) @binding(0) var volume: texture_3d<f32>;
@group(0) @binding(1) var interpolator: sampler;
@group(0) @binding(2) var<uniform> camera: Camera;
@group(0) @binding(3) var frozenVolume: texture_3d<f32>;

const extent = vec3f(1,.58,1);

fn volumeUV(point: vec3f) -> vec3f {
    var tex = point / (extent * 2) + .5;
    tex.y = 1 - tex.y;
    return tex;
}

fn rayInterval(origin: vec3f, inverse: vec3f, bounds: vec3f) -> vec2f {
    let a = (-bounds - origin) * inverse;
    let b = (bounds - origin) * inverse;
    let near = min(a,b);
    let far = max(a,b);
    return vec2f(max(max(near.x,near.y),near.z), min(min(far.x,far.y),far.z));
}

fn reciprocal(direction: vec3f) -> vec3f {
    return select(vec3f(-1),vec3f(1),direction >= vec3f(0)) / max(abs(direction),vec3f(.00001));
}

fn sunlightAt(point: vec3f, sun: vec3f, inverseSun: vec3f, opacity: f32) -> f32 {
    let span = rayInterval(point,inverseSun,extent);
    let start = max(.024,span.x);
    if (span.y <= start) { return 1; }
    let stepSize = (span.y - start) / 6;
    var depth = 0.;
    for (var i = 0; i < 6; i++) {
        let tex = volumeUV(point + sun * (start + (f32(i) + .5) * stepSize));
        let water = textureSampleLevel(volume,interpolator,tex,2);
        let edge = min(min(tex.x,1 - tex.x),min(tex.z,1 - tex.z));
        let solids = textureSampleLevel(frozenVolume,interpolator,tex,0).rg;
        depth += (water.y + water.z + water.w * .12 + .16 * solids.x + .09 * solids.y) * smoothstep(0,.075,edge);
    }
    return exp(-depth * stepSize * 15 * opacity);
}

// Integrate sunlit air and its cloud shadows along a coarse viewing ray.
fn airScattering(origin: vec3f, direction: vec3f, inverse: vec3f, sun: vec3f, inverseSun: vec3f, opacity: f32) -> f32 {
    let span = rayInterval(origin,inverse,vec3f(1.43,.59,1.43));
    let stepSize = (span.y - span.x) / 7;
    if (stepSize <= 0) { return 0; }
    var scattered = 0.;
    for (var i = 0; i < 7; i++) {
        let point = origin + direction * (span.x + (f32(i) + .5) * stepSize);
        let edge = 1 - smoothstep(.92,1.41,max(abs(point.x),abs(point.z)));
        let fade = edge * (1 - smoothstep(.36,.59,abs(point.y)));
        if (fade > 0) { scattered += fade * (sunlightAt(point,sun,inverseSun,opacity) - .82); }
    }
    return scattered * stepSize;
}

struct Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
    let p = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    return Vertex(vec4f(p * 2 - 1, 0, 1), vec2f(p.x, 1 - p.y));
}

fn cloudGrain(cell: vec3f) -> f32 {
    var p = fract(cell * vec3f(.1031,.11369,.13787));
    p += vec3f(dot(p,p.yzx + 19.19));
    return fract((p.x + p.y) * p.z);
}
fn cloudDetail(position: vec3f) -> f32 {
    var cell = floor(position);
    let f = smoothstep(vec3f(0),vec3f(1),fract(position));
    let near = mix(mix(cloudGrain(cell),cloudGrain(cell + vec3f(1,0,0)),f.x),
        mix(cloudGrain(cell + vec3f(0,1,0)),cloudGrain(cell + vec3f(1,1,0)),f.x),f.y);
    cell.z += 1.;
    let far = mix(mix(cloudGrain(cell),cloudGrain(cell + vec3f(1,0,0)),f.x),
        mix(cloudGrain(cell + vec3f(0,1,0)),cloudGrain(cell + vec3f(1,1,0)),f.x),f.y);
    return mix(near,far,f.z);
}

@fragment fn fragment(input: Vertex) -> @location(0) vec4f {
    let screen = vec2f(input.uv.x * 2 - 1, 1 - input.uv.y * 2);
    let vapour = camera.flags.x == 1;
    let precipitationOnly = camera.flags.x == 2;
    let dynamicLighting = camera.sun.w > .5 && !vapour;
    var direction = -camera.eye.xyz;
    let offset = camera.right.xyz * (screen.x * camera.right.w) + camera.up.xyz * (screen.y * camera.up.w);
    var origin = -direction * 4 + vec3f(0,camera.flags.w,0);
    if (dynamicLighting) { direction = normalize(direction + offset / 4); }
    else { origin += offset; }
    let inverse = reciprocal(direction);
    let span = rayInterval(origin,inverse,extent);
    let start = span.x;
    let end = span.y;
    let skyHeight = clamp(input.uv.y,0,1);
    var sky = select(mix(vec3f(.13,.31,.52),vec3f(.44,.61,.75),skyHeight),
                     mix(vec3f(.040,.087,.15),vec3f(.16,.26,.37),skyHeight),vapour);
    let ground = origin + direction * ((-.58 - origin.y) * inverse.y);
    let onGround = direction.y < -.00001 && ground.y < origin.y && max(abs(ground.x),abs(ground.z)) < 1;
    if (onGround) {
        let grid = abs(fract(ground.xz * 8 + .5) - .5);
        let line = 1 - smoothstep(.015,.045,min(grid.x,grid.y));
        sky = mix(vec3f(.095,.17,.21),vec3f(.19,.32,.35),line * .55);
    }
    let sun = camera.sun.xyz;
    var inverseSun = vec3f(0);
    var sunColour = vec3f(1);
    var bowSpectrum = vec3f(0);
    var daylight = 1.;
    var sunward = 0.;
    var background = select(sky * sky,sky,vapour);
    if (dynamicLighting) {
        inverseSun = reciprocal(sun);
        daylight = smoothstep(.01,.78,sun.y);
        let airMass = 1 / (.13 + .87 * sun.y);
        sunColour = exp(-vec3f(.085,.19,.43) * airMass);
        let cosine = dot(direction,sun);
        // The primary bow is centred on the antisolar direction, with red on the outside.
        if (!precipitationOnly && cosine < -.71 && cosine > -.80) {
            let angle = degrees(acos(-cosine));
            let spectral = (vec3f(42.2,41.35,40.45) - angle) * vec3f(2.5,2.5,2.2);
            bowSpectrum = exp(-spectral * spectral);
        }
        sunward = pow(max(0,cosine),4);
        let rayleigh = .75 * (1 + cosine * cosine);
        let aerosol = pow(max(0,cosine),14);
        let daySky = mix(vec3f(.035,.13,.32),vec3f(.30,.52,.70),skyHeight);
        let twilight = mix(vec3f(.019,.031,.090),vec3f(.102,.095,.158),skyHeight);
        let glow = vec3f(1,.31,.08) * (.06 + .32 * sunward) * (1 - daylight) * skyHeight;
        let disc = smoothstep(.9994,.9997,cosine);
        background = mix(twilight,daySky,daylight) * (.75 + .25 * rayleigh) + glow
            + sunColour * (.24 * aerosol + 2 * disc);
        if (onGround) {
            let transmission = sunlightAt(ground,sun,inverseSun,camera.eye.w);
            let incidence = .16 + 1.44 * sqrt(sun.y);
            background = sky * sky * (vec3f(.55,.61,.71) + incidence * sunColour * transmission);
        }
        let shafts = airScattering(origin,direction,inverse,sun,inverseSun,camera.eye.w);
        let scatterStrength = (.40 + .32 * sunward) * (1 - .63 * daylight);
        background = max(vec3f(0),background + sunColour * shafts * scatterStrength * select(1,.55,onGround));
    }
    var cloud = vec4f(0);
    var rainbow = vec3f(0);
    if (end > start) {
        let stepSize = (end - start) / camera.flags.y;
        for (var i = 0; i < i32(camera.flags.y); i++) {
            let point = origin + direction * (start + (f32(i) + .5) * stepSize);
            let tex = volumeUV(point);
            let water = textureSampleLevel(volume,interpolator,tex,0);
            var cloudWater = water.yz;
            if (!vapour) { cloudWater = mix(cloudWater,textureSampleLevel(volume,interpolator,tex,2).yz,.45); }
            let condensate = cloudWater.x + cloudWater.y;
            var solids = vec2f(0);
            if (!vapour) { solids = textureSampleLevel(frozenVolume,interpolator,tex,0).rg; }
            let falling = vec3f(water.w,solids);
            var precip = vec3f(0);
            let time = camera.flags.z;
            if (falling.x > .003 && !vapour) { precip.x = falling.x * (.29 + 1.1 *
                smoothstep(.37,.78,cloudDetail(tex * vec3f(110,14,110) - vec3f(0,time*8,0)))); }
            if (falling.y > .003) { precip.y = falling.y * (.28 + 1.45 *
                smoothstep(.43,.83,cloudDetail(tex * vec3f(64,55,64) - vec3f(time*.7,time*4,0)))); }
            if (falling.z > .003) { precip.z = falling.z * (.28 + 2.3 *
                smoothstep(.54,.88,cloudDetail(tex * vec3f(69,63,69) - vec3f(0,time*13,0)))); }
            let precipitationDensity = precip.x + precip.y + precip.z;
            var cloudDensity = 0.;
            if (!vapour && !precipitationOnly && condensate > 0.) {
                // Give thin condensate a soft opacity, with texture proportional to its density.
                cloudDensity = 1.25 * pow(condensate,.76);
                if (condensate > .006) {
                    let grain = cloudDetail(tex * vec3f(36,22,36) + camera.flags.z * vec3f(.16,.08,.11));
                    cloudDensity *= mix(1.,mix(.90,1.10,grain),smoothstep(.006,.020,condensate));
                }
            }
            var density = select(cloudDensity + precipitationDensity, max(0,water.x - .24) * .45, vapour);
            let sideDistance = min(min(tex.x,1 - tex.x),min(tex.z,1 - tex.z));
            let boundary = smoothstep(0,.075,sideDistance);
            density *= boundary;
            if (water.w > .003 && max(max(bowSpectrum.x,bowSpectrum.y),bowSpectrum.z) > .018) {
                let transmission = sunlightAt(point,sun,inverseSun,camera.eye.w);
                rainbow += (1 - cloud.a) * bowSpectrum * sunColour * (water.w * boundary * transmission * stepSize * 14);
            }
            if (density < select(.001,.006,vapour)) { continue; }
            var colour = vec3f(.30,.87,.72);
            if (!vapour) {
                var rainColour = vec3f(.41,.72,.92);
                var snowColour = vec3f(.90,.95,1);
                var hailColour = vec3f(.78,.59,.96);
                if (dynamicLighting) {
                    rainColour *= rainColour;
                    snowColour *= snowColour;
                    hailColour *= hailColour;
                }
                let precipColour = (rainColour * precip.x + snowColour * precip.y + hailColour * precip.z)
                    / max(.00001,precipitationDensity);
                colour = precipColour;
                if (cloudDensity > 0.) {
                    if (dynamicLighting) {
                        let transmission = sunlightAt(point,sun,inverseSun,camera.eye.w);
                        let ambient = mix(vec3f(.085,.090,.145),vec3f(.24,.30,.39),daylight) * (1.05 - .38 * tex.y);
                        colour = ambient + sunColour * transmission * (.68 + .26 * sunward);
                    } else {
                        let sunStep = vec3f(-.045,-.078,-.033);
                        let nearSun = textureSampleLevel(volume,interpolator,tex + sunStep,0);
                        let farSun = textureSampleLevel(volume,interpolator,tex + sunStep * 3.,0);
                        let opticalDepth = .21 * condensate + .50 * (nearSun.y + nearSun.z) + .90 * (farSun.y + farSun.z);
                        let sunlight = exp(-5.4 * opticalDepth);
                        let ambient = mix(vec3f(.43,.50,.60),vec3f(.62,.69,.78),1. - tex.y);
                        let daylightTint = mix(vec3f(1.,.985,.96),vec3f(.88,.94,1.),cloudWater.y / condensate);
                        colour = mix(ambient,daylightTint,sunlight);
                    }
                    colour = mix(colour,precipColour,precipitationDensity / (cloudDensity + precipitationDensity));
                }
                if (!dynamicLighting) { colour *= colour; }
            }
            let alpha = 1 - exp(-density * camera.eye.w * stepSize * select(10.,5.,vapour));
            cloud += (1 - cloud.a) * vec4f(colour * alpha, alpha);
            if (cloud.a > .985) { break; }
        }
    }
    let result = cloud.rgb + (1 - cloud.a) * background + rainbow;
    return vec4f(select(sqrt(result),result,vapour),1);
}
