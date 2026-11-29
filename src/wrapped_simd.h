// Included by weather.cpp for the WebAssembly SIMD build.
using Quad = WaterVector;

enum WaterPhase { clouds = 1, crystals = 2, precipitation = 4 };
unsigned char activeWater[2][capacity / 4];

struct WaterActivity {
    v128_t cloud{}, ice{}, rain{};
    void add(Quad c, Quad i, Quad r) {
        cloud = wasm_v128_or(cloud, (v128_t)c);
        ice = wasm_v128_or(ice, (v128_t)i);
        rain = wasm_v128_or(rain, (v128_t)r);
    }
    unsigned char phases() const {
        return (wasm_v128_any_true(cloud) ? clouds : 0) | (wasm_v128_any_true(ice) ? crystals : 0)
            | (wasm_v128_any_true(rain) ? precipitation : 0);
    }
};

Quad lanes(const Cell& a, const Cell& b, const Cell& c, const Cell& d, float Cell::*field) {
    return {a.*field, b.*field, c.*field, d.*field};
}

void pack_cells(Block* blocks, const Cell* cells, unsigned char* activity, int width, int count) {
    for (int row = 0; row < count / width; ++row) {
        WaterActivity water;
        for (int x = 0; x < width; x += 4) {
            const int i = row * width + x;
            const auto& a = cells[i], &b = cells[i + 1], &c = cells[i + 2], &d = cells[i + 3];
            const Block block{lanes(a,b,c,d,&Cell::v), lanes(a,b,c,d,&Cell::c), lanes(a,b,c,d,&Cell::ice),
                lanes(a,b,c,d,&Cell::rain), lanes(a,b,c,d,&Cell::lift), lanes(a,b,c,d,&Cell::forcing),
                lanes(a,b,c,d,&Cell::phase), lanes(a,b,c,d,&Cell::layerOffset)};
            blocks[i / 4] = block;
            water.add(block.c, block.ice, block.rain);
        }
        activity[row] = water.phases();
    }
}

void unpack_cells(Cell* cells, const Block* blocks, int count) {
    for (int i = 0; i < count; i += 4) {
        const auto& b = blocks[i / 4];
        for (int lane = 0; lane < 4; ++lane)
            cells[i + lane] = {b.v[lane], b.c[lane], b.ice[lane], b.rain[lane], b.lift[lane],
                b.forcing[lane], b.phase[lane], b.layerOffset[lane]};
    }
}

Quad minimum(Quad a, Quad b) { return (Quad)wasm_f32x4_pmin((v128_t)a, (v128_t)b); }
Quad maximum(Quad a, Quad b) { return (Quad)wasm_f32x4_pmax((v128_t)a, (v128_t)b); }
Quad splat(float value) { return (Quad)wasm_f32x4_splat(value); }
Quad positive(Quad value) { return maximum(value, splat(0)); }
Quad clamp(Quad value, float lo = 0, float hi = 1) { return minimum(maximum(value, splat(lo)), splat(hi)); }
Quad choose(Quad sign, Quad upstream, Quad downstream) {
    return (Quad)wasm_v128_bitselect((v128_t)upstream, (v128_t)downstream, (v128_t)(sign >= 0.f));
}
Quad flux(Quad speed, Quad upstream, Quad downstream) { return speed * choose(speed, upstream, downstream); }

Quad west(Quad previous, Quad current) {
    return (Quad)wasm_i32x4_shuffle((v128_t)previous, (v128_t)current, 3, 4, 5, 6);
}
Quad east(Quad current, Quad next) {
    return (Quad)wasm_i32x4_shuffle((v128_t)current, (v128_t)next, 1, 2, 3, 4);
}

struct Interleaved { v128_t a, b, c, d; };
Interleaved interleave_water(Quad v, Quad c, Quad ice, Quad rain) {
    const auto lowVc = wasm_i32x4_shuffle((v128_t)v,(v128_t)c,0,4,1,5);
    const auto highVc = wasm_i32x4_shuffle((v128_t)v,(v128_t)c,2,6,3,7);
    const auto lowIr = wasm_i32x4_shuffle((v128_t)ice,(v128_t)rain,0,4,1,5);
    const auto highIr = wasm_i32x4_shuffle((v128_t)ice,(v128_t)rain,2,6,3,7);
    return {wasm_i32x4_shuffle(lowVc,lowIr,0,1,4,5), wasm_i32x4_shuffle(lowVc,lowIr,2,3,6,7),
        wasm_i32x4_shuffle(highVc,highIr,0,1,4,5), wasm_i32x4_shuffle(highVc,highIr,2,3,6,7)};
}

void project_wrapped(int w, int h, int d, bool section, int slice) {
    const int columns = w / 4, rows = section ? h : d;
    const auto* grid = states[side].blocks;
    for (int row = 0; row < rows; ++row) for (int x = 0; x < columns; ++x) {
        const auto* first = grid + ((section ? slice * h + row : row * h) * columns + x);
        Quad v = first->v, c = first->c, ice = first->ice, rain = first->rain;
        if (!section) {
            for (int y = 1; y < h; ++y) {
                const auto& block = first[y * columns];
                v = maximum(v,block.v);
                c = maximum(c,block.c);
                ice = maximum(ice,block.ice);
                rain = maximum(rain,block.rain);
            }
        }
        const auto channels = interleave_water(v,c,ice,rain);
        auto* out = projected + (row * columns + x) * 16;
        wasm_v128_store(out,channels.a);
        wasm_v128_store(out + 4,channels.b);
        wasm_v128_store(out + 8,channels.c);
        wasm_v128_store(out + 12,channels.d);
    }
}

struct VolumeRows {
    const Block *center, *north, *south, *below, *above;
    const Block &left, &right;
    int x;

    Quad west_of(Quad Block::*field) const { return west(left.*field, center[x].*field); }
    Quad east_of(Quad Block::*field) const { return east(center[x].*field, right.*field); }
};

struct FaceFluxes { Quad west, east, north, south, below, above; };

struct SurfaceNoise {
    static constexpr int widthLimit = 128;
    struct Samples {
        float base[widthLimit * widthLimit], current[widthLimit * widthLimit], next[widthLimit * widthLimit];
    };
    Samples patch, pulse, moisture;
    int width{}, depth{};
    unsigned seed{}, slice{};
    float frequency{};
    bool heterogeneous{};
    float easing{};

    void prepare(int w, int d) {
        const auto nextSeed = unsigned(p[25]), nextSlice = unsigned(p[34]);
        const float phase = p[34] - nextSlice;
        easing = phase * phase * (3 - 2 * phase);
        if (width == w && depth == d && seed == nextSeed && slice == nextSlice
            && frequency == p[31] && heterogeneous == (p[24] > 0)) return;
        width = w;
        depth = d;
        seed = nextSeed;
        slice = nextSlice;
        frequency = p[31];
        heterogeneous = p[24] > 0;
        auto init = [&](Samples& out, int index, float u, float v, float scale, unsigned key) {
            const auto period = unsigned(scale);
            const float x = u * scale, z = v * scale;
            out.base[index] = ground_noise(x, z, key, period);
            out.current[index] = slice == 0 ? out.base[index] : ground_noise(x, z, key ^ (slice * 0x9e3779b9u), period);
            out.next[index] = ground_noise(x, z, key ^ ((slice + 1) * 0x9e3779b9u), period);
        };
        for (int z = 0; z < d; ++z) for (int x = 0; x < w; ++x) {
            const int i = z * w + x;
            const float u = float(x) / w, v = float(z) / d;
            if (heterogeneous) {
                init(patch, i, u, v, frequency, seed);
                init(pulse, i, u, v, 6, seed ^ 7369u);
            }
            init(moisture, i, u, v, 5, seed ^ 19237u);
        }
    }

    Quad sample(const Samples& field, int index, float variation) const {
        const Quad base = (Quad)wasm_v128_load(field.base + index);
        if (p[34] == 0) return base;
        const Quad current = (Quad)wasm_v128_load(field.current + index);
        const Quad next = (Quad)wasm_v128_load(field.next + index);
        return base + (current + (next - current) * easing - base) * variation;
    }

    void apply(int index, float supply, Quad& heat, Quad& vapour) const {
        Quad input = splat(supply * .68f);
        if (heterogeneous) {
            const Quad hot = clamp((sample(patch,index,.28f) - .50f) * 2.85f);
            const Quad phase = p[7] + sample(pulse,index,.22f);
            const Quad offset = phase - (Quad)wasm_f32x4_trunc((v128_t)phase) - .5f;
            const Quad thermalPulse = clamp(1 - (Quad)wasm_f32x4_abs((v128_t)offset) * 2);
            input += p[24] * (hot * hot * thermalPulse * 2.3f - input);
        }
        const Quad wet = .4f + .6f * sample(moisture,index,.15f);
        heat += (1 - heat) * p[12] * .035f * input;
        vapour += positive(1 - vapour) * p[8] * wet * (.35f + input * 1.1f);
    }
};
SurfaceNoise surfaceNoise;

Quad move_water(const VolumeRows& row, FaceFluxes faces, Quad Block::*field, float diffusion) {
    const Quad here = row.center[row.x].*field, left = row.west_of(field), right = row.east_of(field);
    const Quad near = row.north[row.x].*field, far = row.south[row.x].*field;
    const Quad below = row.below[row.x].*field, above = row.above[row.x].*field;
    return here + flux(faces.west, left, here) - flux(faces.east, here, right)
        + flux(faces.north, near, here) - flux(faces.south, here, far)
        + flux(faces.below, below, here) - flux(faces.above, here, above)
        + diffusion * (left + right + near + far + below + above - 6 * here);
}

Quad move_rain(const VolumeRows& row, FaceFluxes faces, bool ceiling) {
    const Quad here = row.center[row.x].rain;
    return positive(here + flux(faces.west * .65f, row.west_of(&Block::rain), here)
        - flux(faces.east * .65f, here, row.east_of(&Block::rain))
        + flux(faces.north * .65f, row.north[row.x].rain, here)
        - flux(faces.south * .65f, here, row.south[row.x].rain)
        + (faces.below * .65f - .30f) * here
        - (faces.above * .65f - (ceiling ? 0 : .30f)) * row.above[row.x].rain);
}

void tick_wrapped(int w, int h, int d) {
    const int columns = w / 4;
    const auto* old = states[side].blocks;
    auto* next = new (states[side ^ 1].blocks) Block[capacity / 4];
    const auto* previousActivity = activeWater[side];
    auto* nextActivity = activeWater[side ^ 1];
    const float layerStep = 11.f / (h - 1), halfLayer = .5f / (h - 1);
    const float mixing = p[9] * .18f, diffusion = .009f + p[9] * .065f;
    const float inversionWarmth = p[32];
    const float airBuoyancy = 1.5f - p[15];
    const float warmAnomaly = (.025f + p[24] * .105f) * clamp(p[12] * .45f);
    surfaceNoise.prepare(w, d);
    auto row = [=](int y, int z) { return (z & (d - 1)) * h + limit(y, h - 1); };
    auto vertical = [&](const Block& below, const Block& above, float inversion) {
        const Quad anomaly = (below.lift + above.lift) * .5f - warmAnomaly;
        const Quad response = choose(anomaly, splat(1.35f - p[15]), splat(1 - p[15]));
        return clamp(anomaly * response * inversion * .9f
            + (below.forcing - above.forcing) * .10f - (below.rain + above.rain) * .06f, -.14f, .14f);
    };
    auto face = [](Quad a, Quad b) { return (a + b - 1) * .10f; };
    for (int z = 0; z < d; ++z) for (int y = 0; y < h; ++y) {
        const int centerRow = row(y, z), northRow = row(y, z - 1), southRow = row(y, z + 1);
        const int belowRow = row(y + 1, z), aboveRow = row(y - 1, z);
        const auto* center = old + centerRow * columns;
        const auto* north = old + northRow * columns;
        const auto* south = old + southRow * columns;
        const auto* below = old + belowRow * columns;
        const auto* above = old + aboveRow * columns;
        auto* output = next + centerRow * columns;
        // A phase can only be transported here if one of these rows contained it.
        const unsigned active = previousActivity[centerRow] | previousActivity[northRow] | previousActivity[southRow]
            | previousActivity[belowRow] | previousActivity[aboveRow];
        WaterActivity water;
        const bool ground = y == h - 1, ceiling = y == 0;
        const float altitude = 1.f - float(y) / (h - 1);
        const float cap = clamp((p[16] - altitude) * 11 + .45f);
        const float cloudLayer = clamp((altitude - p[35]) * 24);
        const float cold = clamp((altitude - p[18] - p[17] * .19f) * 7);
        const float aboveFreezing = clamp((p[18] + p[17] * .19f - altitude) * 7);
        const float lowCap = ground ? 0 : clamp((p[16] - altitude) * 11 + .45f + layerStep);
        const float highCap = ceiling ? 0 : clamp((p[16] - altitude) * 11 + .45f - layerStep);
        const float aboveAltitude = ceiling ? 1.f : 1.f - float(y - 1) / (h - 1);
        const float overheadSaturation = clamp(.78f + p[17] * .16f - p[13] * aboveAltitude * .73f
            + (1 - highCap) * inversionWarmth + clamp(1 - aboveAltitude * 9) * .19f, .09f, 1.f);
        const float lowerInversion = .12f + .88f * clamp((p[16] - (altitude - halfLayer)) * 11 + .45f);
        const float upperInversion = .12f + .88f * clamp((p[16] - (altitude + halfLayer)) * 11 + .45f);
        const float cycle = 1 + p[7] - altitude * .32f;
        const float pulse = clamp(1 - std::abs(cycle - int(cycle) - .5f) * 2);
        const float supply = .12f + .88f * pulse * pulse;
        for (int x = 0; x < columns; ++x) {
            const auto& a = center[x], &up = below[x], &down = above[x];
            const VolumeRows neighbors{center, north, south, below, above,
                center[(x - 1) & (columns - 1)], center[(x + 1) & (columns - 1)], x};
            const Quad leftSpeed = neighbors.west_of(&Block::phase), rightSpeed = neighbors.east_of(&Block::phase);
            const FaceFluxes faces{face(leftSpeed,a.phase), face(a.phase,rightSpeed),
                face(north[x].layerOffset,a.layerOffset), face(a.layerOffset,south[x].layerOffset),
                ground ? splat(0) : vertical(up,a,lowerInversion),
                ceiling ? splat(0) : vertical(a,down,upperInversion)};
            Quad vapour = move_water(neighbors, faces, &Block::v, diffusion);
            Quad cloud = active & clouds ? positive(move_water(neighbors, faces, &Block::c, diffusion)) : splat(0);
            Quad ice = active & crystals ? positive(move_water(neighbors, faces, &Block::ice, diffusion)) : splat(0);
            Quad rain = active & precipitation ? move_rain(neighbors, faces, ceiling) : splat(0);

            const Quad ux = (a.phase - .5f) * 1.30f, uz = (a.layerOffset - .5f) * 1.30f;
            const Quad uy = clamp((a.lift * airBuoyancy * 2.2f + (up.forcing - down.forcing) * .45f)
                * cap - a.rain * .50f, -.65f, .65f);
            const Quad wx = (Quad)wasm_f32x4_abs((v128_t)ux) * .55f, wy = (Quad)wasm_f32x4_abs((v128_t)uy) * .62f;
            const Quad wz = (Quad)wasm_f32x4_abs((v128_t)uz) * .45f;
            Quad heat = (a.lift + wx * (choose(ux, neighbors.west_of(&Block::lift), neighbors.east_of(&Block::lift)) - a.lift)
                + wy * (choose(uy, up.lift, down.lift) - a.lift)
                + wz * (choose(uz, north[x].lift, south[x].lift) - a.lift)
                + mixing * (up.lift + down.lift - 2 * a.lift)) * .988f;
            if (active & clouds) {
                const Quad skyExposure = ceiling ? splat(1) : 1 - clamp((down.c + down.ice) * 8);
                const Quad dryAir = ceiling ? splat(1) : 1 - clamp(down.v / overheadSaturation);
                heat -= .020f * clamp(a.c * 8) * skyExposure * (.18f + .82f * dryAir);
            }
            if (ground) surfaceNoise.apply(z * w + x * 4, supply, heat, vapour);
            vapour = positive(vapour);

            const Quad leftPressure = neighbors.west_of(&Block::forcing), rightPressure = neighbors.east_of(&Block::forcing);
            const Quad meanPressure = (leftPressure + rightPressure + north[x].forcing + south[x].forcing) * .25f;
            const Quad verticalDivergence = (down.lift * highCap - up.lift * lowCap) * airBuoyancy;
            const Quad divergence = rightSpeed - leftSpeed + south[x].layerOffset - north[x].layerOffset
                + p[27] * verticalDivergence * .65f;
            const Quad pressure = a.forcing + (.16f * (meanPressure - a.forcing) - divergence * .09f
                + (.5f - a.forcing) * .006f);
            const Quad vx = a.phase + ((leftPressure - rightPressure) * .15f + (.5f - a.phase) * .012f);
            const Quad vz = a.layerOffset + ((north[x].forcing - south[x].forcing) * .15f + (.5f - a.layerOffset) * .012f);

            const Quad heatEffect = heat * .14f - positive(uy) * .36f * p[27];
            const Quad liquidSaturation = clamp(.78f + p[17] * .16f + heatEffect - p[13] * altitude * .73f
                + (1 - cap) * inversionWarmth + clamp(1 - altitude * 9) * .19f, .09f, 1);
            const Quad liquidExcess = vapour - liquidSaturation;
            const Quad iceExcess = vapour - liquidSaturation * (1 - .18f * cold);
            if (!active && (cloudLayer == 0 || !wasm_v128_any_true((v128_t)(iceExcess > 0.f)))) {
                output[x] = {vapour, splat(0), splat(0), splat(0), clamp(heat, -1), clamp(pressure), clamp(vx), clamp(vz)};
                continue;
            }
            const Quad toLiquid = positive(liquidExcess) * p[10] * cloudLayer * (1 - cold);
            const Quad toIce = positive(iceExcess) * p[10] * cloudLayer * cold;
            const Quad condensed = toLiquid + toIce;
            vapour -= condensed;
            cloud += toLiquid;
            ice += toIce;
            const Quad freeze = cloud * cold * .075f;
            const Quad melt = ice * aboveFreezing * .035f;
            cloud += melt - freeze;
            ice += freeze - melt;
            const Quad drying = positive(-liquidExcess) * p[11];
            const Quad retainedCloud = cloud * cloudLayer, retainedIce = ice * cloudLayer;
            const Quad dryCloud = minimum(retainedCloud, drying);
            const Quad lostCloud = cloud - retainedCloud + dryCloud;
            const Quad lostIce = ice - retainedIce + minimum(retainedIce, positive(-iceExcess) * p[11] * .55f);
            cloud -= lostCloud;
            ice -= lostIce;
            vapour += lostCloud + lostIce;
            heat += p[27] * .30f * (condensed - lostCloud - lostIce);
            const Quad precip = positive(cloud - (.24f - .15f * p[20])) * p[20] * .18f;
            const Quad icePrecip = positive(ice - .20f) * p[20] * .075f;
            const Quad rainLoss = minimum(rain, positive(liquidSaturation - vapour) * .07f);
            output[x] = {positive(vapour + rainLoss), positive(cloud - precip), positive(ice - icePrecip),
                positive(rain + precip + icePrecip - rainLoss), clamp(heat, -1), clamp(pressure), clamp(vx), clamp(vz)};
            water.add(output[x].c, output[x].ice, output[x].rain);
        }
        nextActivity[centerRow] = water.phases();
    }
}
