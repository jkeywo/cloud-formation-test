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
    let vapour = camera.flags.x > .5;
    let skyHeight = clamp(input.uv.y,0,1);
    var sky = select(mix(vec3f(.13,.31,.52),vec3f(.44,.61,.75),skyHeight),
                     mix(vec3f(.040,.087,.15),vec3f(.16,.26,.37),skyHeight),vapour);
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
            var cloudWater = water.yz;
            if (!vapour) { cloudWater = mix(cloudWater,textureSampleLevel(volume,interpolator,tex,2).yz,.45); }
            let condensate = cloudWater.x + cloudWater.y;
            let rainDensity = water.w * .20;
            var cloudDensity = 0.;
            if (!vapour && condensate > 0.) {
                // Give thin condensate a soft opacity, with texture proportional to its density.
                cloudDensity = 1.25 * pow(condensate,.76);
                if (condensate > .006) {
                    let grain = cloudDetail(tex * vec3f(36,22,36) + camera.flags.z * vec3f(.16,.08,.11));
                    cloudDensity *= mix(1.,mix(.90,1.10,grain),smoothstep(.006,.020,condensate));
                }
            }
            var density = select(cloudDensity + rainDensity, max(0,water.x - .24) * .45, vapour);
            let sideDistance = min(min(tex.x,1 - tex.x),min(tex.z,1 - tex.z));
            density *= smoothstep(0,.075,sideDistance);
            if (density < select(.001,.006,vapour)) { continue; }
            var colour = vec3f(.30,.87,.72);
            if (!vapour) {
                let rainColour = vec3f(.36,.43,.51);
                colour = rainColour;
                if (cloudDensity > 0.) {
                    // Sample sunward condensate for direct light and keep diffuse skylight in shadow.
                    let sunStep = vec3f(-.045,-.078,-.033);
                    let nearSun = textureSampleLevel(volume,interpolator,tex + sunStep,0);
                    let farSun = textureSampleLevel(volume,interpolator,tex + sunStep * 3.,0);
                    let opticalDepth = .21 * condensate + .50 * (nearSun.y + nearSun.z) + .90 * (farSun.y + farSun.z);
                    let sunlight = exp(-5.4 * opticalDepth);
                    let ambient = mix(vec3f(.43,.50,.60),vec3f(.62,.69,.78),1. - tex.y);
                    let sunColour = mix(vec3f(1.,.985,.96),vec3f(.88,.94,1.),cloudWater.y / condensate);
                    colour = mix(ambient,sunColour,sunlight);
                    colour = mix(colour,rainColour,rainDensity / (cloudDensity + rainDensity));
                }
                // Blend cloud and daylight in approximate linear light.
                colour *= colour;
            }
            let alpha = 1 - exp(-density * camera.eye.w * stepSize * select(10.,5.,vapour));
            cloud += (1 - cloud.a) * vec4f(colour * alpha, alpha);
            if (cloud.a > .985) { break; }
        }
    }
    let background = select(sky * sky,sky,vapour);
    let result = cloud.rgb + (1 - cloud.a) * background;
    return vec4f(select(sqrt(result),result,vapour),1);
}
