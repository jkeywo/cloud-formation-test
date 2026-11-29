struct Cell { water: vec4f, air: vec4f }
@group(0) @binding(0) var<storage, read> field: array<Cell>;
@group(0) @binding(1) var volume: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(2) var fineVolume: texture_3d<f32>;
@group(0) @binding(3) var linearSampler: sampler;
@group(0) @binding(4) var<storage, read> frozen: array<vec2f>;
@group(0) @binding(5) var precipitation: texture_storage_3d<rgba8unorm, write>;

@compute @workgroup_size(4, 4, 4)
fn pack(@builtin(global_invocation_id) pos: vec3u) {
    let dims = textureDimensions(volume);
    if (any(pos >= dims)) { return; }
    let i = (pos.z * dims.y + pos.y) * dims.x + pos.x;
    textureStore(volume, vec3i(pos), field[i].water);
    textureStore(precipitation, vec3i(pos), vec4f(frozen[i],0,0));
}

@compute @workgroup_size(4, 4, 4)
fn packCoarse(@builtin(global_invocation_id) pos: vec3u) {
    let dims = textureDimensions(volume);
    if (any(pos >= dims)) { return; }
    let fineSize = vec3f(textureDimensions(fineVolume));
    let corner = pos * 4;
    var sum = vec3f(0);
    // Each trilinear sample averages one of the eight 2×2×2 blocks.
    for (var z = 0u; z < 2u; z++) {
        for (var y = 0u; y < 2u; y++) {
            for (var x = 0u; x < 2u; x++) {
                let centre = vec3f(corner + 2 * vec3u(x,y,z)) + 1.;
                sum += textureSampleLevel(fineVolume,linearSampler,centre / fineSize,0).yzw;
            }
        }
    }
    textureStore(volume, vec3i(pos), vec4f(0,sum * .125));
}
