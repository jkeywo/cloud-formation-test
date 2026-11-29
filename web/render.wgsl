struct Display {
    grid: vec4u,
    slice: u32,
    vapour: u32,
    opacity: f32,
    time: f32,
}
@group(0) @binding(0) var<storage, read> field: array<vec4f>;
@group(0) @binding(1) var<uniform> display: Display;

struct Vertex {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
}
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
    let p = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    return Vertex(vec4f(p * 2.0 - 1.0, 0, 1), vec2f(p.x, 1.0 - p.y));
}
fn dimensions() -> vec2i {
    return vec2i(i32(display.grid.x), i32(select(display.grid.z, display.grid.y,
        display.grid.w != 0 || display.grid.z == 1)));
}
fn cell(p: vec2i) -> vec4f {
    let grid = dimensions();
    let mask = grid - 1;
    let y = select(p.y & mask.y, clamp(p.y, 0, mask.y), display.grid.w != 0);
    return field[u32(y * grid.x + (p.x & mask.x))];
}
fn sampleField(pos: vec2f) -> vec4f {
    let p = vec2i(floor(pos));
    let f = fract(pos);
    return mix(mix(cell(p), cell(p + vec2i(1,0)), f.x),
                    mix(cell(p + vec2i(0,1)), cell(p + vec2i(1,1)), f.x), f.y);
}
fn grain(point: vec2f) -> f32 {
    var p = fract(point * vec2f(.1031,.11369));
    p += vec2f(dot(p, p.yx + 19.19));
    return fract(p.x * p.y);
}
fn cloudTexture(pos: vec2f) -> f32 {
    let p = floor(pos);
    let f = smoothstep(vec2f(0),vec2f(1),fract(pos));
    return mix(mix(grain(p),grain(p + vec2f(1,0)),f.x),
               mix(grain(p + vec2f(0,1)),grain(p + vec2f(1,1)),f.x),f.y);
}
@fragment fn fragment(input: Vertex) -> @location(0) vec4f {
    let pos = input.uv * vec2f(dimensions()) - 0.5;
    let water = sampleField(pos);
    let vapour = display.vapour != 0;
    let daylight = mix(vec3f(.10,.29,.53),vec3f(.49,.70,.81),input.uv.y * input.uv.y);
    let sky = select(select(vec3f(.038,.107,.17), daylight, display.grid.w != 0),vec3f(.027,.05,.10),vapour);
    let rainSky = mix(sky, vec3f(.22,.36,.46), clamp(water.w * 3, 0, .65));
    let density = (water.y + water.z) * display.opacity;
    let sunward = sampleField(pos - vec2f(.8,1.25));
    let textureDetail = cloudTexture(pos * 1.4 + display.time * vec2f(.29,.11))
        + cloudTexture(pos * .6 + 31.7 + display.time * vec2f(.12,.07)) - 1.;
    let lighting = clamp(.70 + 1.8 * (water.y + water.z - sunward.y - sunward.z) + .035 * textureDetail, .25, 1.);
    let alpha = select(1. - exp(-2.1 * density * (1. + .12 * textureDetail)), smoothstep(.02,.85,water.x), vapour);
    let iceTint = mix(vec3f(1.,.98,.95),vec3f(.86,.92,1.),clamp(water.z * 5, 0, 1));
    let colour = select(mix(vec3f(.45,.54,.67),iceTint,lighting),
                       mix(vec3f(.08,.25,.35),vec3f(.41,.97,.80),alpha), vapour);
    return vec4f(mix(rainSky,colour,select(alpha,sqrt(alpha),vapour)),1.);
}
