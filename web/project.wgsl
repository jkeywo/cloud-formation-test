struct Cell { water: vec4f, air: vec4f }
struct Display {
    grid: vec4u,
    slice: u32,
    vapour: u32,
    opacity: f32,
    padding: u32,
}
@group(0) @binding(0) var<storage, read> field: array<Cell>;
@group(0) @binding(1) var<storage, read_write> image: array<vec4f>;
@group(0) @binding(2) var<uniform> display: Display;

@compute @workgroup_size(8, 8)
fn project(@builtin(global_invocation_id) pos: vec3u) {
    let w = display.grid.x;
    let h = display.grid.y;
    let d = display.grid.z;
    let section = display.grid.w != 0;
    let slice = section || d == 1;
    if (pos.x >= w || pos.y >= select(d, h, slice)) { return; }
    let z = select(select(pos.y, 0, d == 1), display.slice, section);
    let y = select(0, pos.y, slice);
    let start = z * h * w + pos.x;
    var value = field[start + y * w].water;
    if (!slice) {
        for (var level = 1u; level < h; level++) {
            value = max(value, field[start + level * w].water);
        }
    }
    image[pos.y * w + pos.x] = value;
}
