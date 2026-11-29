struct Cell { water: vec4f, air: vec4f }
struct Display {
    grid: vec4u,
    slice: u32,
    mode: u32,
    opacity: f32,
    time: f32,
}
@group(0) @binding(0) var<storage, read> field: array<Cell>;
@group(0) @binding(1) var<storage, read_write> image: array<vec4f>;
@group(0) @binding(2) var<uniform> display: Display;
@group(0) @binding(3) var<storage, read> frozen: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> frozenImage: array<vec2f>;

@compute @workgroup_size(8, 8)
fn project(@builtin(global_invocation_id) pos: vec3u) {
    let w = display.grid.x;
    let h = display.grid.y;
    let d = display.grid.z;
    let section = display.grid.w != 0;
    if (pos.x >= w || pos.y >= select(d, h, section)) { return; }
    let z = select(pos.y, display.slice, section);
    let y = select(0, pos.y, section);
    let start = z * h * w + pos.x;
    var value = field[start + y * w].water;
    var solids = frozen[start + y * w];
    if (!section) {
        for (var level = 1u; level < h; level++) {
            value = max(value, field[start + level * w].water);
            solids = max(solids, frozen[start + level * w]);
        }
    }
    image[pos.y * w + pos.x] = value;
    frozenImage[pos.y * w + pos.x] = solids;
}
