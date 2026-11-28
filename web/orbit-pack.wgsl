struct Cell { water: vec4f, air: vec4f }
@group(0) @binding(0) var<storage, read> field: array<Cell>;
@group(0) @binding(1) var volume: texture_storage_3d<rgba8unorm, write>;

@compute @workgroup_size(4, 4, 4)
fn pack(@builtin(global_invocation_id) pos: vec3u) {
    let dims = textureDimensions(volume);
    if (any(pos >= dims)) { return; }
    textureStore(volume, vec3i(pos), field[(pos.z * dims.y + pos.y) * dims.x + pos.x].water);
}
