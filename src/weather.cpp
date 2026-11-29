#include <cmath>
#include <cstring>
#include <memory>
#include <new>
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif

#ifdef __EMSCRIPTEN__
// The standalone loader reads memory.buffer again after allocating state.
extern "C" void emscripten_notify_memory_growth(int) {}
#endif

namespace {
// The air fields store heat anomaly, pressure and two horizontal velocities.
struct Cell { float v, c, ice, rain, lift, forcing, phase, layerOffset, snow, hail; };
static_assert(sizeof(Cell) == 10 * sizeof(float));
constexpr int standardCapacity = 1024 * 1024;
constexpr int capacity = 256 * 256 * 64;
#ifdef __wasm_simd128__
using WaterVector = float __attribute__((vector_size(16)));
struct Block {
    // Each lane is a neighbouring x cell. The same storage also holds the fallback layout.
    WaterVector v, c, ice, rain, lift, forcing, phase, layerOffset, snow, hail;
};
static_assert(sizeof(Block) == 4 * sizeof(Cell));
int packedWidth, packedHeight, packedDepth;
#endif
unsigned char* states[2];
int allocatedCells;
bool reserve_states(int count) {
    if (count <= allocatedCells) return true;
    const auto bytes = count * sizeof(Cell);
    std::unique_ptr<unsigned char[]> first(new (std::nothrow) unsigned char[bytes]);
    if (!first) return false;
    std::unique_ptr<unsigned char[]> second(new (std::nothrow) unsigned char[bytes]);
    if (!second) return false;
    delete[] states[0];
    delete[] states[1];
    states[0] = first.release();
    states[1] = second.release();
    allocatedCells = count;
    return true;
}
Cell* cells(int index) { return reinterpret_cast<Cell*>(states[index]); }
Cell* begin_cells(int index) { return new (states[index]) Cell[allocatedCells]; }
#ifdef __wasm_simd128__
Block* blocks(int index) { return reinterpret_cast<Block*>(states[index]); }
Block* begin_blocks(int index) { return new (states[index]) Block[allocatedCells / 4]; }
#endif
// The same scratch buffer holds a 1024² float projection or the largest RGBA8 volume.
float projected[standardCapacity * 4];
float p[36];
int side;

float min(float a, float b) { return a < b ? a : b; }
float max(float a, float b) { return a > b ? a : b; }
float clamp(float x, float lo = 0, float hi = 1) { return min(max(x, lo), hi); }
int limit(int x, int hi) { return x < 0 ? 0 : (x > hi ? hi : x); }
float mix(float a, float b, float t) { return a + (b - a) * t; }
float ground_hash(unsigned x, unsigned z, unsigned seed) {
    unsigned value = x * 0x9e3779b9u ^ z * 0x85ebca6bu ^ seed;
    value = (value ^ (value >> 16)) * 0x7feb352du;
    value = (value ^ (value >> 15)) * 0x846ca68bu;
    return float((value ^ (value >> 16)) >> 8) / 16777216.f;
}
float ground_noise(float x, float z, unsigned seed, unsigned period) {
    const auto i = unsigned(x), j = unsigned(z);
    float a = x - i, b = z - j;
    a = a * a * (3 - 2 * a);
    b = b * b * (3 - 2 * b);
    auto sample = [=](unsigned u, unsigned v) {
        return ground_hash(u % period, v % period, seed);
    };
    return mix(mix(sample(i,j), sample(i+1,j),a), mix(sample(i,j+1), sample(i+1,j+1),a),b);
}
float evolving_noise(float x, float z, unsigned seed, unsigned period, float time, float variation) {
    const auto slice = unsigned(time);
    const float phase = time - slice;
    const float eased = phase * phase * (3 - 2 * phase);
    const auto key = [=](unsigned index) { return seed ^ (index * 0x9e3779b9u); };
    const float base = ground_noise(x,z,seed,period);
    if (time == 0) return base;
    const float current = slice == 0 ? base : ground_noise(x,z,key(slice),period);
    const float next = ground_noise(x,z,key(slice + 1),period);
    return mix(base, mix(current,next,eased), variation);
}
float flux(float speed, float upstream, float downstream) { return speed * (speed >= 0 ? upstream : downstream); }

template<typename T>
struct FallingWater { T rain, snow, hail; };

// Keep the scalar and SIMD phase exchanges in the same order for reproducibility.
template<typename T, typename Maximum, typename Minimum, typename Unit>
FallingWater<T> precipitate(T& vapour, T& cloud, T& ice, T rain, T snow, T hail,
                           T saturation, T iceSaturation, T cold, T warm, T rise,
                           float rate, Maximum maximum, Minimum minimum, Unit unit) {
    const T newRain = maximum(0, cloud - (.24f - .15f * rate)) * rate * .18f;
    const T newSnow = maximum(0, ice - .20f) * rate * .085f;
    cloud -= newRain;
    ice -= newSnow;
    const T meltedSnow = snow * warm * .42f;
    const T meltedHail = hail * warm * .012f;
    const T dry = maximum(0, iceSaturation - vapour);
    const T snowLoss = (snow - meltedSnow) * dry * .26f;
    const T hailLoss = (hail - meltedHail) * dry * .032f;
    snow += newSnow - meltedSnow - snowLoss;
    hail -= meltedHail + hailLoss;
    const T rainLoss = rain * maximum(0, saturation - vapour) * .36f;
    rain += newRain + meltedSnow + meltedHail - rainLoss;
    vapour += rainLoss + snowLoss + hailLoss;

    // Compact ice grows by riming in rising air that still contains supercooled droplets.
    const T riming = cold * (1 - cold) * 4 * unit((rise - .09f) * 5) * unit(cloud * 6);
    const T snowSeeds = snow * riming * .15f;
    const T frozenRain = rain * riming * .09f;
    const T accreted = minimum(cloud, (hail + snowSeeds + frozenRain) * riming * .22f);
    cloud -= accreted;
    snow -= snowSeeds;
    rain -= frozenRain;
    return {rain, snow, hail + snowSeeds + frozenRain + accreted};
}

struct Water { float vapour, cloud, ice, rain; };
#ifndef __wasm_simd128__
struct WaterVector {
    float v, c, i, r;
    friend WaterVector operator+(WaterVector a, WaterVector b) {
        return {a.v + b.v, a.c + b.c, a.i + b.i, a.r + b.r};
    }
    friend WaterVector operator-(WaterVector a, WaterVector b) {
        return {a.v - b.v, a.c - b.c, a.i - b.i, a.r - b.r};
    }
    friend WaterVector operator*(float factor, WaterVector a) {
        return {factor * a.v, factor * a.c, factor * a.i, factor * a.r};
    }
};
#endif

WaterVector water_of(const Cell& cell) {
    WaterVector value;
    std::memcpy(&value, &cell, sizeof(value));
    return value;
}

struct SurfaceInput { float heat, wetness; };
SurfaceInput surface_input(int w, int d, int x, int z, float supply) {
    float heat = supply * .68f;
    const float u = float(x) / w, v = float(z) / d;
    const auto seed = unsigned(p[25]);
    if (p[24] > 0) {
        const float patch = evolving_noise(u * p[31], v * p[31], seed, unsigned(p[31]), p[34], .28f);
        const float phase = p[7] + evolving_noise(u * 6, v * 6, seed ^ 7369u, 6, p[34], .22f);
        const float pulse = clamp(1 - std::abs(phase - int(phase) - .5f) * 2);
        const float hot = clamp((patch - .50f) * 2.85f);
        heat += p[24] * (hot * hot * pulse * 2.3f - heat);
    }
    const float wetness = .4f + .6f * evolving_noise(u * 5, v * 5, seed ^ 19237u, 5, p[34], .15f);
    return {heat, wetness};
}

#ifdef __wasm_simd128__
#include "wrapped_simd.h"
#endif

void tick_scalar(int w, int h, int d) {
    const auto* old = cells(side);
    auto* next = begin_cells(side ^ 1);
    auto row = [=](int y, int z) {
        return old + ((z & (d - 1)) * h + limit(y, h - 1)) * w;
    };
    const float layerStep = 11.f / float(h - 1), halfLayer = .5f / (h - 1);
    const float mixing = p[9] * .18f, diffusion = .009f + p[9] * .065f;
    const float inversionWarmth = p[32];
    const float inversionStrength = clamp(inversionWarmth / .28f);
    auto transmission = [=](float level) { return 1 - (1 - clamp(level)) * inversionStrength; };
    const float airBuoyancy = 1.5f - p[15];
    for (int z = 0; z < d; ++z) for (int y = 0; y < h; ++y) {
        const auto* center = row(y, z);
        const auto* north = row(y, z - 1);
        const auto* south = row(y, z + 1);
        const auto* below = row(y + 1, z);
        const auto* above = row(y - 1, z);
        auto* target = next + (z * h + y) * w;
        const float altitude = 1.0f - float(y) / (h - 1);
        const float inversionLevel = (p[16] - altitude) * 11 + .45f;
        const float cap = transmission(inversionLevel);
        const float inversionHeating = (1 - clamp(inversionLevel)) * inversionWarmth;
        const float saturation = .78f + p[17] * .16f - p[13] * altitude * .73f + inversionHeating;
        const float freezingOffset = altitude - p[18] - p[17] * .19f - inversionHeating * .60f;
        const float lowerInversion = .12f + .88f * transmission((p[16] - (altitude - halfLayer)) * 11 + .45f);
        const float upperInversion = .12f + .88f * transmission((p[16] - (altitude + halfLayer)) * 11 + .45f);
        const float belowCap = transmission(inversionLevel + layerStep);
        const float aboveCap = transmission(inversionLevel - layerStep);
        const float aboveAltitude = y > 0 ? 1.f - float(y - 1) / (h - 1) : 1.f;
        const float overheadSaturation = clamp(.78f + p[17] * .16f - p[13] * aboveAltitude * .73f
            + (1 - clamp(inversionLevel - layerStep)) * inversionWarmth, .09f, 1.f);
        for (int x = 0; x < w; ++x) {
            const Cell& a = center[x];
            const Cell& left = center[(x - 1) & (w - 1)];
            const Cell& right = center[(x + 1) & (w - 1)];
            const Cell& near = north[x];
            const Cell& far = south[x];
            const float ux = (a.phase - .5f) * 1.30f, uz = (a.layerOffset - .5f) * 1.30f;
            const Cell& nx = ux < 0 ? right : left;
            const Cell& nz = uz < 0 ? far : near;
            const Cell& up = below[x];
            const Cell& down = above[x];
            const float cycle = 1 + p[7] - altitude * .32f;
            const float pulse = clamp(1 - std::abs(cycle - int(cycle) - .5f) * 2);
            const float supply = .12f + .88f * pulse * pulse;
            const float buoyancy = (a.lift * airBuoyancy * 2.2f + (up.forcing - down.forcing) * .45f)
                * cap - a.rain * .50f;
            const float uy = clamp(buoyancy, -.65f, .65f);
            const Cell& ny = uy >= 0 ? up : down;
            const float wx = std::abs(ux) * .55f, wy = std::abs(uy) * .62f, wz = std::abs(uz) * .45f;
            const WaterVector at = water_of(a);
            const WaterVector upWater = water_of(up), downWater = water_of(down);
            auto face = [](float before, float after) { return (before + after - 1) * .10f; };
            const float westFlux = face(left.phase, a.phase);
            const float eastFlux = face(a.phase, right.phase);
            const float northFlux = face(near.layerOffset, a.layerOffset);
            const float southFlux = face(a.layerOffset, far.layerOffset);
            // Heat anomalies and pressure differences drive air through each vertical face.
            auto vertical = [&](const Cell& below, const Cell& above, float inversion) {
                const float anomaly = (below.lift + above.lift) * .5f;
                const float response = (anomaly >= 0 ? 1.35f : 1.f) - p[15];
                return clamp(anomaly * response * inversion * .9f
                    + (below.forcing - above.forcing) * .10f - (below.rain + above.rain) * .06f, -.14f, .14f);
            };
            const float lowerFlux = y < h - 1 ? vertical(up, a, lowerInversion) : 0;
            const float upperFlux = y > 0 ? vertical(a, down, upperInversion) : 0;
            const WaterVector westWater = water_of(left), eastWater = water_of(right);
            const WaterVector northWater = water_of(near), southWater = water_of(far);
            const WaterVector transported = at + westFlux * (westFlux >= 0 ? westWater : at) - eastFlux * (eastFlux >= 0 ? at : eastWater)
                + northFlux * (northFlux >= 0 ? northWater : at) - southFlux * (southFlux >= 0 ? at : southWater)
                + lowerFlux * (lowerFlux >= 0 ? upWater : at) - upperFlux * (upperFlux >= 0 ? at : downWater)
                + diffusion * (westWater + eastWater + northWater + southWater + upWater + downWater - 6 * at);
            const float rain = max(0, a.rain + flux(westFlux * .65f, left.rain, a.rain) - flux(eastFlux * .65f, a.rain, right.rain)
                + flux(northFlux * .65f, near.rain, a.rain) - flux(southFlux * .65f, a.rain, far.rain)
                + (lowerFlux * .65f - .30f) * a.rain - (upperFlux * .65f - (y > 0 ? .30f : 0)) * down.rain);
            auto moveFrozen = [&](float Cell::*field, float drift, float fall, float growth) {
                const float here = a.*field;
                const float lowerFall = fall + growth * clamp((here + up.*field) * 7);
                const float upperFall = y > 0 ? fall + growth * clamp((here + down.*field) * 7) : 0;
                return max(0, here + flux(westFlux * drift, left.*field, here) - flux(eastFlux * drift, here, right.*field)
                    + flux(northFlux * drift, near.*field, here) - flux(southFlux * drift, here, far.*field)
                    + flux(lowerFlux * drift - lowerFall, up.*field, here)
                    - flux(upperFlux * drift - upperFall, here, down.*field));
            };
            const float snow = moveFrozen(&Cell::snow, .85f, .095f, 0);
            const float hail = moveFrozen(&Cell::hail, .95f, .11f, .29f);
            Water water;
            std::memcpy(&water, &transported, sizeof(water));
            float vapour = water.vapour;
            float localLift = (a.lift + wx * (nx.lift - a.lift) + wy * (ny.lift - a.lift)
                + wz * (nz.lift - a.lift) + mixing * (up.lift + down.lift - 2 * a.lift)) * .988f;
            if (a.c > 0) {
                // Longwave cooling is strongest at exposed liquid cloud tops.
                const float skyExposure = y == 0 ? 1 : 1 - clamp((down.c + down.ice) * 8);
                const float dryAir = y == 0 ? 1 : 1 - clamp(down.v / overheadSaturation);
                localLift -= .020f * clamp(a.c * 8) * skyExposure * (.18f + .82f * dryAir);
            }
            if (y == h - 1) {
                const auto [heat, wetness] = surface_input(w, d, x, z, supply);
                localLift += (1 - localLift) * p[12] * .035f * heat;
                const float surfaceSaturation = clamp(saturation + localLift * .14f, .09f, 1.f);
                vapour += max(0, surfaceSaturation - vapour) * p[8] * wetness * (.35f + heat * 1.1f);
            }
            float pressure = a.forcing, vx = a.phase, vz = a.layerOffset;
            const float mean = (left.forcing + right.forcing + near.forcing + far.forcing) * .25f;
            const float risingBelow = y < h - 1 ? up.lift * belowCap : 0;
            const float risingAbove = y > 0 ? down.lift * aboveCap : 0;
            const float verticalDivergence = (risingAbove - risingBelow) * airBuoyancy;
            const float divergence = right.phase - left.phase + far.layerOffset - near.layerOffset
                + verticalDivergence * (.55f * .65f);
            pressure += .16f * (mean - pressure) - divergence * .09f + (.5f - pressure) * .006f;
            vx += (left.forcing - right.forcing) * .15f + (.5f - vx) * .012f;
            vz += (near.forcing - far.forcing) * .15f + (.5f - vz) * .012f;
            vapour = max(0, vapour);
            float cloud = max(0, water.cloud);
            float ice = max(0, water.ice);
            const float heatEffect = localLift * .14f - uy * .36f * p[27];
            const float liquidSaturation = clamp(saturation + heatEffect, .09f, 1.f);
            const float fromFreezing = freezingOffset - heatEffect * .60f;
            const float cold = clamp(fromFreezing * 7), aboveFreezing = clamp(-fromFreezing * 7);
            const float iceSaturation = liquidSaturation * (1 - .18f * cold);
            const float liquidExcess = vapour - liquidSaturation, iceExcess = vapour - iceSaturation;
            const float toLiquid = max(0, liquidExcess) * p[10] * (1 - cold);
            const float toIce = max(0, iceExcess) * p[10] * cold;
            const float condensed = toLiquid + toIce;
            vapour -= condensed;
            cloud += toLiquid;
            ice += toIce;
            const float freeze = cloud * cold * .075f;
            const float melt = ice * aboveFreezing * .035f;
            cloud += melt - freeze;
            ice += freeze - melt;
            const float lostCloud = min(cloud, max(0, -liquidExcess) * p[11]);
            const float lostIce = min(ice, max(0, -iceExcess) * p[11] * .55f);
            cloud -= lostCloud;
            ice -= lostIce;
            vapour += lostCloud + lostIce;
            localLift += p[26] * .30f * (condensed - lostCloud - lostIce);
            const auto falling = precipitate(vapour, cloud, ice, rain, snow, hail,
                liquidSaturation, iceSaturation, cold, aboveFreezing, uy, p[20],
                max, min, [](float value) { return clamp(value); });
            target[x] = {max(0, vapour), max(0, cloud), max(0, ice), max(0, falling.rain), clamp(localLift, -1.f),
                clamp(pressure), clamp(vx), clamp(vz), max(0, falling.snow), max(0, falling.hail)};
        }
    }
}

}

extern "C" {
void* weather_state() {
#ifdef __wasm_simd128__
    if (packedWidth) {
        // Snapshots use the idle buffer. Rendering reads the packed state directly.
        auto* staging = begin_cells(side ^ 1);
        unpack_cells(staging, blocks(side), packedWidth * packedHeight * packedDepth);
        return staging;
    }
#endif
    if (!allocatedCells) {
        if (!reserve_states(standardCapacity)) return nullptr;
        return new (states[side]) Cell[allocatedCells]{};
    }
    return cells(side);
}

void* weather_upload_state(int count) {
    if (count < 0 || count > capacity || !reserve_states(count ? count : standardCapacity)) return nullptr;
#ifdef __wasm_simd128__
    packedWidth = 0;
#endif
    return begin_cells(side);
}

void weather_prepare_wrapped(int w, int h, int d) {
#ifdef __wasm_simd128__
    if (w < 4 || w > SurfaceNoise::widthLimit || d < 2 || d > SurfaceNoise::widthLimit ||
        h < 2 || h > 1024 || h > allocatedCells / (w * d) || (w & (w - 1)) || (h & (h - 1)) || (d & (d - 1))) return;
    packedWidth = w;
    packedHeight = h;
    packedDepth = d;
    // Reuse the simulation's two buffers even when their layout changes.
    auto* target = begin_blocks(side ^ 1);
    pack_cells(target, cells(side), activeWater[side ^ 1], w, w * h * d);
    side ^= 1;
#endif
}

void* weather_parameters() { return p; }

void weather_tick() {
    const int w = int(p[0]), h = int(p[1]), d = int(p[2]);
    if (w < 2 || h < 2 || d < 2 || w > 1024 || h > 1024 || d > 256 ||
        (w & (w - 1)) || (h & (h - 1)) || (d & (d - 1))) return;
    if (!allocatedCells && !weather_state()) return;
    if (w * h * d > allocatedCells) return;
#ifdef __wasm_simd128__
    if (packedWidth) {
        if (w != packedWidth || h != packedHeight || d != packedDepth) return;
        tick_wrapped(w, h, d);
    }
    else
#endif
    tick_scalar(w, h, d);
    side ^= 1;
}

const unsigned char* weather_rgba(int w, int h, int d) {
    const int count = w * h * d;
    auto* image = reinterpret_cast<unsigned char*>(projected);
#ifdef __wasm_simd128__
    auto bytes = [](v128_t water) {
        const auto value = wasm_f32x4_pmin(water, wasm_f32x4_splat(1));
        return wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_add(
            wasm_f32x4_mul(value, wasm_f32x4_splat(255)), wasm_f32x4_splat(.5f)));
    };
    if (packedWidth) {
        for (int i = 0; i < count; i += 4) {
            const auto& block = blocks(side)[i / 4];
            const auto a = wasm_u16x8_narrow_i32x4(bytes((v128_t)block.v), bytes((v128_t)block.c));
            const auto b = wasm_u16x8_narrow_i32x4(bytes((v128_t)block.ice), bytes((v128_t)block.rain));
            const auto lanes = wasm_u8x16_narrow_i16x8(a, b);
            wasm_v128_store(image + i * 4, wasm_i8x16_shuffle(lanes, lanes,
                0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15));
        }
        return image;
    }
    for (int i = 0; i < count; i += 4) {
        const auto* row = cells(side) + i;
        const auto a = wasm_u16x8_narrow_i32x4(bytes(wasm_v128_load(row)), bytes(wasm_v128_load(row + 1)));
        const auto b = wasm_u16x8_narrow_i32x4(bytes(wasm_v128_load(row + 2)), bytes(wasm_v128_load(row + 3)));
        wasm_v128_store(image + i * 4, wasm_u8x16_narrow_i16x8(a, b));
    }
#else
    for (int i = 0; i < count; ++i) {
        const Cell& cell = cells(side)[i];
        const float fields[] = {cell.v, cell.c, cell.ice, cell.rain};
        for (int j = 0; j < 4; ++j) image[i * 4 + j] = static_cast<unsigned char>(clamp(fields[j]) * 255 + .5f);
    }
#endif
    return image;
}

const unsigned char* weather_frozen_rgba(int w, int h, int d) {
    const int count = w * h * d;
    auto* image = reinterpret_cast<unsigned char*>(projected);
#ifdef __wasm_simd128__
    if (packedWidth) {
        auto bytes = [](Quad water) {
            const Quad scaled = clamp(water) * 255.f + .5f;
            return wasm_i32x4_trunc_sat_f32x4((v128_t)scaled);
        };
        const auto zero = wasm_i32x4_splat(0);
        for (int row = 0; row < h * d; ++row) {
            auto* line = image + row * w * 4;
            if (!(activeWater[side][row] & (snowfall | hailfall))) {
                std::memset(line, 0, w * 4);
                continue;
            }
            for (int x = 0; x < w; x += 4) {
                const auto& block = blocks(side)[(row * w + x) / 4];
                const auto phases = wasm_u16x8_narrow_i32x4(bytes(block.snow), bytes(block.hail));
                const auto lanes = wasm_u8x16_narrow_i16x8(phases, zero);
                wasm_v128_store(line + x * 4, wasm_i8x16_shuffle(lanes, lanes,
                    0, 4, 8, 8, 1, 5, 8, 8, 2, 6, 8, 8, 3, 7, 8, 8));
            }
        }
        return image;
    }
#endif
    for (int i = 0; i < count; ++i) {
        const float snow = cells(side)[i].snow, hail = cells(side)[i].hail;
        image[i * 4] = static_cast<unsigned char>(clamp(snow) * 255 + .5f);
        image[i * 4 + 1] = static_cast<unsigned char>(clamp(hail) * 255 + .5f);
        image[i * 4 + 2] = image[i * 4 + 3] = 0;
    }
    return image;
}

const float* weather_frozen_projection(int w, int h, int d, int section, int slice) {
    const int rows = section ? h : d;
    for (int row = 0; row < rows; ++row) for (int x = 0; x < w; ++x) {
        const int layer = section ? slice : row;
        const int start = section ? row : 0, end = section ? row + 1 : h;
        float snow = 0, hail = 0;
        for (int y = start; y < end; ++y) {
            const int cell = (layer * h + y) * w + x;
#ifdef __wasm_simd128__
            if (packedWidth) {
                const auto& block = blocks(side)[cell / 4];
                snow = max(snow, block.snow[cell % 4]);
                hail = max(hail, block.hail[cell % 4]);
                continue;
            }
#endif
            snow = max(snow, cells(side)[cell].snow);
            hail = max(hail, cells(side)[cell].hail);
        }
        projected[(row * w + x) * 2] = snow;
        projected[(row * w + x) * 2 + 1] = hail;
    }
    return projected;
}

const float* weather_projection(int w, int h, int d, int section, int slice) {
#ifdef __wasm_simd128__
    if (packedWidth) {
        project_wrapped(w, h, d, section != 0, slice);
        return projected;
    }
#endif
    const int rows = section ? h : d;
    for (int row = 0; row < rows; ++row) for (int x = 0; x < w; ++x) {
        const int layer = section ? slice : row;
        const int y = section ? row : 0;
        Cell value = cells(side)[(layer * h + y) * w + x];
        if (!section) {
            for (int level = 1; level < h; ++level) {
                const Cell cell = cells(side)[(layer * h + level) * w + x];
                value.v = max(value.v, cell.v);
                value.c = max(value.c, cell.c);
                value.ice = max(value.ice, cell.ice);
                value.rain = max(value.rain, cell.rain);
            }
        }
        const int i = (row * w + x) * 4;
        projected[i] = value.v;
        projected[i + 1] = value.c;
        projected[i + 2] = value.ice;
        projected[i + 3] = value.rain;
    }
    return projected;
}
}
