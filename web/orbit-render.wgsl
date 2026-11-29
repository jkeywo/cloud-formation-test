struct Camera { eye: vec4f, right: vec4f, up: vec4f, flags: vec4f }
@group(0) @binding(0) var volume: texture_3d<f32>;
@group(0) @binding(1) var interpolator: sampler;
@group(0) @binding(2) var<uniform> camera: Camera;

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
    let direction = -camera.eye.xyz;
    let origin = -direction * 4 + camera.right.xyz * (screen.x * camera.right.w)
                               + camera.up.xyz * (screen.y * camera.up.w);
    let extent = vec3f(1,.58,1);
    let inverse = sign(direction + .000001) / max(abs(direction),vec3f(.00001));
    let a = (-extent - origin) * inverse;
    let b = (extent - origin) * inverse;
    let entry = min(a,b);
    let exit = max(a,b);
    let start = max(max(entry.x,entry.y),entry.z);
    let end = min(min(exit.x,exit.y),exit.z);
    var sky = mix(vec3f(.040,.087,.15),vec3f(.16,.26,.37),clamp(input.uv.y,0,1));
    let ground = origin + direction * ((-.58 - origin.y) * inverse.y);
    if (direction.y < -.00001 && ground.y < origin.y && max(abs(ground.x),abs(ground.z)) < 1) {
        let grid = abs(fract(ground.xz * 8 + .5) - .5);
        let line = 1 - smoothstep(.015,.045,min(grid.x,grid.y));
        sky = mix(vec3f(.095,.17,.21),vec3f(.19,.32,.35),line * .55);
    }
    var cloud = vec4f(0);
    if (end > start) {
        let stepSize = (end - start) / camera.flags.y;
        for (var i = 0; i < i32(camera.flags.y); i++) {
            let point = origin + direction * (start + (f32(i) + .5) * stepSize);
            var tex = point / (extent * 2) + .5;
            tex.y = 1 - tex.y;
            let water = textureSampleLevel(volume,interpolator,tex,0);
            let vapour = camera.flags.x > .5;
            var density = select(water.y + water.z, max(0,water.x - .24) * .45, vapour);
            if (!vapour) {
                if (density > .012) {
                    let grain = cloudDetail(tex * vec3f(42,22,42) + camera.flags.z * vec3f(.29,.11,.18));
                    let edge = 1 - smoothstep(.045,.19,density);
                    let shaped = max(0,density - .010 - edge * .038 * grain);
                    density = pow(shaped,.78) * 1.75;
                } else { density = 0; }
                density += water.w * .20;
            }
            let sideDistance = min(min(tex.x,1 - tex.x),min(tex.z,1 - tex.z));
            density *= smoothstep(0,.075,sideDistance);
            if (density < .006) { continue; }
            let sunStep = vec3f(-.042,-.065,-.034);
            let lit = textureSampleLevel(volume,interpolator,tex + sunStep,0);
            let farther = textureSampleLevel(volume,interpolator,tex + sunStep * 2.8,0);
            let shadow = lit.y + lit.z + .65 * (farther.y + farther.z);
            let light = .29 + .71 * exp(-2.4 * shadow);
            var colour = mix(vec3f(.39,.48,.60),mix(vec3f(1,.98,.95),vec3f(.80,.89,1),clamp(water.z * 5,0,1)),light);
            if (!vapour) { colour = mix(colour,vec3f(.26,.34,.44),clamp(water.w * .20 / max(.02,density),0,1)); }
            if (vapour) { colour = vec3f(.30,.87,.72); }
            let alpha = 1 - exp(-density * camera.eye.w * stepSize * select(10.,5.,vapour));
            cloud += (1 - cloud.a) * vec4f(colour * alpha, alpha);
            if (cloud.a > .985) { break; }
        }
    }
    return vec4f(cloud.rgb + (1 - cloud.a) * sky,1);
}
