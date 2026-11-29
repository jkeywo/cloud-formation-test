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
// The volume stores heat, pressure and two horizontal velocities in the four air
// channels. The independent 2D worlds retain their original source fields.
struct Cell { float v, c, ice, rain, lift, forcing, phase, layerOffset; };
static_assert(sizeof(Cell) == 8 * sizeof(float));
struct Brush { float x, y, z, radius, depth, amount, kind, reserved; };
constexpr int standardCapacity = 1024 * 1024;
constexpr int capacity = 256 * 256 * 64;
#ifdef __wasm_simd128__
using WaterVector = float __attribute__((vector_size(16)));
struct Block {
    // Each lane is a neighbouring x cell. The same storage also holds the fallback layout.
    WaterVector v, c, ice, rain, lift, forcing, phase, layerOffset;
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
Brush brushes[128];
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
float ground_noise(float x, float z, unsigned seed, unsigned period = 0) {
    const auto i = unsigned(x), j = unsigned(z);
    float a = x - i, b = z - j;
    a = a * a * (3 - 2 * a);
    b = b * b * (3 - 2 * b);
    auto sample = [=](unsigned u, unsigned v) {
        return ground_hash(period ? u % period : u, period ? v % period : v, seed);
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
SurfaceInput surface_input(bool wrapped, int w, int d, int x, int z, float supply) {
    float heat = wrapped ? supply * .68f :
        supply * (.45f + .55f * std::abs(2.f * x / (w - 1) - 1) * std::abs(2.f * z / (d - 1) - 1));
    const float u = float(x) / (wrapped ? w : w - 1), v = float(z) / (wrapped ? d : d - 1);
    const auto seed = unsigned(p[25]);
    if (p[24] > 0) {
        const float patch = evolving_noise(u * p[31], v * p[31], seed, wrapped ? unsigned(p[31]) : 0, p[34], .28f);
        const float phase = p[7] + evolving_noise(u * 6, v * 6, seed ^ 7369u, wrapped ? 6 : 0, p[34], .22f);
        const float pulse = clamp(1 - std::abs(phase - int(phase) - .5f) * 2);
        const float hot = clamp((patch - .50f) * 2.85f);
        const float inland = wrapped ? 1 : clamp(min(min(u, 1 - u), min(v, 1 - v)) * 9);
        heat += p[24] * (hot * hot * pulse * inland * 2.3f - heat);
    }
    const float wetness = wrapped ? .4f + .6f * evolving_noise(u * 5, v * 5, seed ^ 19237u, 5, p[34], .15f) : 0;
    return {heat, wetness};
}

#ifdef __wasm_simd128__
#include "wrapped_simd.h"
#endif

template<bool open, bool wrapped, bool sky>
void tick_cells(int w, int h, int d) {
    constexpr bool sides = open && !wrapped;
    const int stamps = int(p[4]);
    const float xscale = w / 256.0f, yscale = h / 128.0f;
    const float warmLayerTop = .095f + .162f * (1 - p[15]);
    const float windSpeed = std::sqrt(p[5] * p[5] + p[6] * p[6]);
    const auto* old = cells(side);
    auto* next = begin_cells(side ^ 1);
    auto row = [=](int y, int z) {
        return old + ((sides ? limit(z, d - 1) : z & (d - 1)) * h +
            (sky ? limit(y, h - 1) : y & (h - 1))) * w;
    };
    const float layerStep = 11.f / float(h - 1), halfLayer = .5f / (h - 1);
    const float mixing = p[9] * .18f, diffusion = .009f + p[9] * .065f;
    const float inversionWarmth = open ? p[32] : .17f;
    const float airBuoyancy = 1.5f - p[15];
    const float warmAnomaly = (.025f + p[24] * .105f) * clamp(p[12] * .45f);
    for (int z = 0; z < d; ++z) for (int y = 0; y < h; ++y) {
        const auto* center = row(y, z);
        const auto* north = row(y, z - 1);
        const auto* south = row(y, z + 1);
        const auto* below = row(y + 1, z);
        const auto* above = row(y - 1, z);
        auto* target = next + (z * h + y) * w;
        const float altitude = 1.0f - float(y) / (h - 1);
        const float layer = sky ? max(0, 1 - std::abs(altitude - p[16]) * 8) : 0;
        const float cap = sky ? clamp((p[16] - altitude) * 11 + 0.45f) : 1;
        const float legacyX = clamp((p[5] + p[19] * altitude * float(sky)) * xscale, -.8f, .8f);
        const float cold = sky ? clamp((altitude - p[18] - p[17] * .19f) * 7) : 0;
        const float aboveFreezing = open ? clamp((p[18] + p[17] * .19f - altitude) * 7) : 1 - cold;
        const float cloudLayer = open && sky ? clamp((altitude - p[35]) * 24) : 1.f;
        const float warmAir = sky && !wrapped ? clamp((warmLayerTop - altitude) * 17) : 0;
        const float requestedWind = windSpeed * max(0, 1 + p[19] * altitude);
        // Compress strong winds for stable advection while preserving their direction.
        const float excessWind = max(0, requestedWind - .75f);
        const float windScale = (min(.75f, requestedWind) + .15f * excessWind / (.15f + excessWind))
            / max(.001f, windSpeed);
        const float windX = p[5] * windScale, windZ = p[6] * windScale;
        const float ground = clamp(1 - altitude * 9);
        const float lowerInversion = .12f + .88f * clamp((p[16] - (altitude - halfLayer)) * 11 + .45f);
        const float upperInversion = .12f + .88f * clamp((p[16] - (altitude + halfLayer)) * 11 + .45f);
        const float belowCap = clamp((p[16] - altitude) * 11 + .45f + layerStep);
        const float aboveCap = clamp((p[16] - altitude) * 11 + .45f - layerStep);
        const float aboveAltitude = y > 0 ? 1.f - float(y - 1) / (h - 1) : 1.f;
        const float overheadSaturation = clamp(.78f + p[17] * .16f - p[13] * aboveAltitude * .73f
            + (1 - aboveCap) * inversionWarmth + clamp(1 - aboveAltitude * 9) * .19f, .09f, 1.f);
        for (int x = 0; x < w; ++x) {
            const Cell& a = center[x];
            const bool edgeX = x == 0 || x == w - 1;
            const bool edgeZ = open && (z == 0 || z == d - 1);
            const bool edge = sides && (edgeX || edgeZ);
            const float inwardX = x == 0 ? 1.f : (x == w - 1 ? -1.f : 0.f);
            const float inwardZ = z == 0 ? 1.f : (z == d - 1 ? -1.f : 0.f);
            const Cell& left = center[sides ? limit(x - 1, w - 1) : (x - 1) & (w - 1)];
            const Cell& right = center[sides ? limit(x + 1, w - 1) : (x + 1) & (w - 1)];
            const Cell& near = north[x];
            const Cell& far = south[x];
            const float ux = open ? (a.phase - .5f) * 1.30f : legacyX;
            const float uz = open ? (a.layerOffset - .5f) * 1.30f : 0.f;
            const float inflow = sides ? max(0.f, inwardX * p[5]) + max(0.f, inwardZ * p[6]) : 0;
            const Cell& nx = ux < 0 ? right : left;
            const Cell& nz = open ? (uz < 0 ? far : near) : a;
            const Cell& up = below[x];
            const Cell& down = above[x];
            const float forcing = a.forcing;
            const float cycle = 1 + p[7] + (open ? 0.f : a.phase) - altitude * .32f * float(sky);
            const float pulse = clamp(1 - std::abs(cycle - int(cycle) - .5f) * 2);
            const float supply = .12f + .88f * pulse * pulse;
            const float thermal = max(0, a.v - .32f) * (1 - p[15]) * (0.45f + forcing) * 1.8f;
            const float legacyLift = sky ? (p[12] * forcing * (.95f - .40f * altitude) * (.24f + .70f * pulse)
                + thermal + a.lift * 2) * cap - (a.rain * .55f + p[23] * (1 - forcing) * 3) : 0;
            const float buoyancy = (a.lift * airBuoyancy * 2.2f + (up.forcing - down.forcing) * .45f)
                * cap - a.rain * .50f;
            const float uy = clamp(open ? buoyancy : (sky ? legacyLift * yscale : -p[6] * xscale), -.65f, .65f);
            const Cell& ny = uy >= 0 ? up : down;
            const float wx = std::abs(ux) * .55f, wy = std::abs(uy) * .62f, wz = std::abs(uz) * .45f;
            const WaterVector at = water_of(a);
            const WaterVector upWater = water_of(up), downWater = water_of(down);
            WaterVector transported;
            float rain;
            if constexpr (wrapped) {
                auto face = [](float before, float after) { return (before + after - 1) * .10f; };
                const float westFlux = face(left.phase, a.phase);
                const float eastFlux = face(a.phase, right.phase);
                const float northFlux = face(near.layerOffset, a.layerOffset);
                const float southFlux = face(a.layerOffset, far.layerOffset);
                // Warm patches rise relative to their surroundings. The cooler air descends,
                // so the entire capped layer is not fed by a uniform upward current.
                auto vertical = [&](const Cell& below, const Cell& above, float inversion) {
                    const float anomaly = (below.lift + above.lift) * .5f - warmAnomaly;
                    const float response = (anomaly >= 0 ? 1.35f : 1.f) - p[15];
                    return clamp(anomaly * response * inversion * .9f
                        + (below.forcing - above.forcing) * .10f - (below.rain + above.rain) * .06f, -.14f, .14f);
                };
                const float lowerFlux = y < h - 1 ? vertical(up, a, lowerInversion) : 0;
                const float upperFlux = y > 0 ? vertical(a, down, upperInversion) : 0;
                const WaterVector westWater = water_of(left), eastWater = water_of(right);
                const WaterVector northWater = water_of(near), southWater = water_of(far);
                transported = at + westFlux * (westFlux >= 0 ? westWater : at) - eastFlux * (eastFlux >= 0 ? at : eastWater)
                    + northFlux * (northFlux >= 0 ? northWater : at) - southFlux * (southFlux >= 0 ? at : southWater)
                    + lowerFlux * (lowerFlux >= 0 ? upWater : at) - upperFlux * (upperFlux >= 0 ? at : downWater)
                    + diffusion * (westWater + eastWater + northWater + southWater + upWater + downWater - 6 * at);
                rain = max(0, a.rain + flux(westFlux * .65f, left.rain, a.rain) - flux(eastFlux * .65f, a.rain, right.rain)
                    + flux(northFlux * .65f, near.rain, a.rain) - flux(southFlux * .65f, a.rain, far.rain)
                    + (lowerFlux * .65f - .30f) * a.rain - (upperFlux * .65f - (y > 0 ? .30f : 0)) * down.rain);
            } else {
                transported = at + wx * (water_of(nx) - at) + wy * (water_of(ny) - at) + wz * (water_of(nz) - at)
                    + mixing * (upWater + downWater - 2 * at);
                rain = sky ? clamp(a.rain + wx * (nx.rain - a.rain) + .64f * (down.rain - a.rain)) : 0;
            }
            Water water;
            std::memcpy(&water, &transported, sizeof(water));
            float vapour = water.vapour;
            if (!open) vapour += p[8] * (sky ? ground * (.015f + .985f * forcing) :
                forcing * forcing * p[12]) * supply;
            if (edge && inflow > 0) {
                const float along = std::abs(inwardX * p[5]) >= std::abs(inwardZ * p[6])
                    ? float(z) / (d - 1) : float(x) / (w - 1);
                float centreHeight = p[22], wet = 1;
                if (p[28] > 0 || p[30] > 0) {
                    const auto seed = unsigned(p[25]);
                    const float variation = evolving_noise(along * 7, 1 + altitude * 4 + supply * .55f, seed ^ 4321u, 0, p[34], .35f);
                    wet += p[28] * (clamp((variation - .30f) * 2.6f) - 1);
                    centreHeight += p[30] * (evolving_noise(along * 5, 2 + supply * .35f, seed ^ 1409u, 0, p[34], .35f) - .5f);
                }
                if (p[29] < 1) {
                    const float offset = (along - .5f) / (p[29] * .5f);
                    const float plume = clamp(1 - offset * offset);
                    wet *= plume * plume;
                }
                const float layerThickness = max(p[14], .7f / (h - 1));
                const float layerFeed = clamp(1 - std::abs(altitude - centreHeight) / layerThickness);
                const float moistAir = .15f + p[8] * 24 * max(0, 1 - altitude * p[26]) + layerFeed * p[21] * 24;
                const float incoming = clamp(.15f + (moistAir - .15f) * wet);
                vapour += clamp(inflow * .6f) * (incoming - vapour);
            }
            const float moistHeight = p[22] + (a.layerOffset - .5f) * .18f;
            if (sky && !open) vapour += p[21] * clamp(1 - std::abs(altitude - moistHeight) / p[14]) * forcing * supply;
            const float exchange = wrapped ? 0 : p[23] * (.35f + .65f * (1 - forcing)) * (1 + a.rain);
            vapour -= exchange * max(0, vapour - .16f);
            float localLift = open ? (a.lift + wx * (nx.lift - a.lift) + wy * (ny.lift - a.lift)
                + wz * (nz.lift - a.lift) + mixing * (up.lift + down.lift - 2 * a.lift)) * .988f : a.lift * .965f;
            if (open && sky && a.c > 0) {
                // Longwave cooling is strongest at exposed liquid cloud tops.
                const float skyExposure = y == 0 ? 1 : 1 - clamp((down.c + down.ice) * 8);
                const float dryAir = y == 0 ? 1 : 1 - clamp(down.v / overheadSaturation);
                localLift -= .020f * clamp(a.c * 8) * skyExposure * (.18f + .82f * dryAir);
            }
            if (open && y == h - 1) {
                const auto [heat, wetness] = surface_input(wrapped, w, d, x, z, supply);
                localLift += (1 - localLift) * p[12] * .035f * heat;
                if (wrapped) vapour += max(0, 1 - vapour) * p[8] * wetness * (.35f + heat * 1.1f);
            }
            float pressure = a.forcing, vx = a.phase, vz = a.layerOffset;
            if (open) {
                const float mean = (left.forcing + right.forcing + near.forcing + far.forcing) * .25f;
                const float risingBelow = y < h - 1 ? up.lift * belowCap : 0;
                const float risingAbove = y > 0 ? down.lift * aboveCap : 0;
                const float verticalDivergence = (risingAbove - risingBelow) * airBuoyancy;
                const float divergence = right.phase - left.phase + far.layerOffset - near.layerOffset
                    + p[27] * verticalDivergence * .65f;
                pressure += .16f * (mean - pressure) - divergence * .09f + (.5f - pressure) * .006f;
                if (inflow > 0) pressure += (.5f + clamp(inflow) * .26f * supply - pressure) * .10f;
                vx += (left.forcing - right.forcing) * .15f + (.5f - vx) * .012f;
                vz += (near.forcing - far.forcing) * .15f + (.5f - vz) * .012f;
                if (sides && edgeX) vx += (.5f + windX * .45f - vx) * .11f;
                if (sides && edgeZ) vz += (.5f + windZ * .45f - vz) * .11f;
            }
            for (int j = 0; j < stamps && (!open || edge); ++j) {
                const Brush b = brushes[j];
                float dx = std::abs((x + .5f) / w - b.x);
                float dy = std::abs((y + .5f) / h - b.y);
                float dz = std::abs((z + .5f) / d - b.z);
                if (!open) dx = min(dx, 1 - dx);
                if (!sky) dy = min(dy, 1 - dy);
                if (!open) dz = 0;
                const float depth = b.depth > 0 ? b.depth : b.radius;
                const float ry = b.reserved != 0 ? depth : b.radius;
                const float rz = b.reserved != 0 ? b.radius : depth;
                if (dx >= b.radius || dy >= ry || dz >= rz) continue;
                const float falloff = clamp(1 - (dx * dx / (b.radius * b.radius) +
                    dy * dy / (ry * ry) + dz * dz / (rz * rz)));
                if (open && (b.kind == 2 || b.kind == 4)) pressure += falloff * b.amount * (b.kind == 2 ? 1 : -1);
                else if (open && b.kind == 3) {
                    vx += inwardX * falloff * b.amount;
                    vz += inwardZ * falloff * b.amount;
                } else if (b.kind == 2) localLift += falloff * b.amount;
                else vapour += falloff * b.amount * (b.kind == 1 ? -1 : 1);
            }
            auto boundWater = [=](float value) { return wrapped ? max(0, value) : clamp(value); };
            vapour = boundWater(vapour * (wrapped ? 1.f : .9985f));
            float cloud = boundWater(water.cloud);
            float ice = boundWater(water.ice);
            const float heatEffect = open ? localLift * .14f - max(0, uy) * .36f * p[27] : 0;
            const float liquidSaturation = sky ? clamp(.78f + p[17] * .16f + heatEffect - p[13] * altitude * .73f
                - (open ? 0 : layer * .19f * p[15]) + (1 - cap) * inversionWarmth + ground * .19f, .09f, 1.f)
                : .68f - p[12] * forcing * .30f;
            const float iceSaturation = open ? liquidSaturation * (1 - .18f * cold) : liquidSaturation;
            const float liquidExcess = vapour - liquidSaturation, iceExcess = vapour - iceSaturation;
            const float toLiquid = max(0, liquidExcess) * p[10] * cloudLayer * (1 - cold);
            const float toIce = max(0, iceExcess) * p[10] * cloudLayer * cold;
            const float condensed = toLiquid + toIce;
            vapour -= condensed;
            cloud += toLiquid;
            ice += toIce;
            const float freeze = cloud * cold * .075f;
            const float melt = ice * aboveFreezing * .035f;
            cloud += melt - freeze;
            ice += freeze - melt;
            const float warmDrying = warmAir * (cloud + ice) * .42f;
            const float drying = max(0, -liquidExcess) * p[11] + warmDrying;
            const float retainedCloud = cloud * cloudLayer;
            const float retainedIce = ice * cloudLayer;
            const float dryCloud = min(retainedCloud, drying);
            const float lostCloud = cloud - retainedCloud + dryCloud;
            const float iceDrying = open ? (max(0, -iceExcess) * p[11] + warmDrying) : drying - dryCloud;
            const float lostIce = ice - retainedIce + min(retainedIce, iceDrying * .55f);
            cloud -= lostCloud;
            ice -= lostIce;
            vapour += lostCloud + lostIce;
            if (open) localLift += p[27] * .30f * (condensed - lostCloud - lostIce);
            const float precip = sky ? max(0, cloud - (.24f - .15f * p[20])) * p[20] * .18f : 0;
            const float icePrecip = wrapped ? max(0, ice - .20f) * p[20] * .075f : 0;
            const float rainLoss = min(rain, max(0, liquidSaturation - vapour) * .07f);
            rain = (rain + precip + icePrecip - rainLoss) * (!wrapped && y == h - 1 ? .68f : 1.0f);
            const float retained = sides ? 1 - max(0, -inwardX * ux) * .38f - max(0, -inwardZ * uz) * .38f : 1;
            target[x] = {boundWater((vapour + rainLoss) * retained), boundWater((cloud - precip) * (1 - exchange * .8f) * retained),
                boundWater((ice - icePrecip) * (1 - exchange * .45f) * retained), boundWater(rain * retained),
                clamp(localLift * retained, open ? -1.f : 0.f), clamp(pressure), clamp(vx), clamp(vz)};
        }
    }
}

template<bool open, bool wrapped>
void tick_view(int w, int h, int d) {
    if (p[3] != 0) tick_cells<open, wrapped, true>(w, h, d);
    else tick_cells<open, wrapped, false>(w, h, d);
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
void* weather_brushes() { return brushes; }

void weather_tick() {
    const int w = int(p[0]), h = int(p[1]), d = int(p[2]), stamps = int(p[4]);
    if (w < 2 || h < 2 || d < 1 || w > 1024 || h > 1024 || d > 256 ||
        stamps < 0 || stamps > 128 ||
        (w & (w - 1)) || (h & (h - 1)) || (d & (d - 1))) return;
    if (!allocatedCells && !weather_state()) return;
    if (w * h * d > allocatedCells) return;
#ifdef __wasm_simd128__
    if (packedWidth) {
        if (w != packedWidth || h != packedHeight || d != packedDepth || p[3] == 0 || p[33] == 0) return;
        tick_wrapped(w, h, d);
    }
    else
#endif
    if (d == 1) tick_view<false, false>(w, h, d);
    else if (p[33] != 0) tick_view<true, true>(w, h, d);
    else tick_view<true, false>(w, h, d);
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

const float* weather_projection(int w, int h, int d, int section, int slice) {
#ifdef __wasm_simd128__
    if (packedWidth) {
        project_wrapped(w, h, d, section != 0, slice);
        return projected;
    }
#endif
    const int rows = section || d == 1 ? h : d;
    for (int row = 0; row < rows; ++row) for (int x = 0; x < w; ++x) {
        const int layer = section ? slice : (d == 1 ? 0 : row);
        const int y = section || d == 1 ? row : 0;
        Cell value = cells(side)[(layer * h + y) * w + x];
        if (!section && d > 1) {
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
