struct Display {
    grid: vec4u,
    slice: u32,
    vapour: u32,
    opacity: f32,
    padding: u32,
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
@fragment fn fragment(input: Vertex) -> @location(0) vec4f {
    let pos = input.uv * vec2f(dimensions()) - 0.5;
    let p = vec2i(floor(pos));
    let f = fract(pos);
    let water = mix(mix(cell(p), cell(p + vec2i(1,0)), f.x),
                    mix(cell(p + vec2i(0,1)), cell(p + vec2i(1,1)), f.x), f.y);
    let sky = mix(vec3f(.027,.05,.10), vec3f(.09,.19,.28), select(.3, input.uv.y, display.grid.w != 0));
    let rainSky = mix(sky, vec3f(.18,.40,.50), clamp(water.w * 3, 0, .65));
    let alpha = select(smoothstep(0.,1.,(water.y + water.z) * display.opacity),
                      smoothstep(.02,.85,water.x), display.vapour != 0);
    let iceTint = mix(vec3f(.91,.97,1.),vec3f(.74,.80,1.),clamp(water.z * 4, 0, 1));
    let colour = select(mix(vec3f(.23,.43,.56),iceTint,sqrt(alpha)),
                       mix(vec3f(.08,.25,.35),vec3f(.41,.97,.80),alpha), display.vapour != 0);
    return vec4f(mix(rainSky,colour,sqrt(alpha)),1.);
}
