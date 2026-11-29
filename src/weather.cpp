#include <cmath>

namespace {
// The volume stores heat, pressure and two horizontal velocities in the four air
// channels. The independent 2D worlds retain their original source fields.
struct Cell { float v, c, ice, rain, lift, forcing, phase, layerOffset; };
struct Brush { float x, y, z, radius, depth, amount, kind, reserved; };
constexpr int capacity = 1024 * 1024;
Cell states[2][capacity];
float projected[capacity * 4];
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
}

extern "C" {
void* weather_state() { return states[side]; }
void* weather_parameters() { return p; }
void* weather_brushes() { return brushes; }

void weather_tick() {
    const int w = int(p[0]), h = int(p[1]), d = int(p[2]);
    const bool sky = p[3] != 0;
    const bool open = d > 1;
    const bool wrapped = open && p[33] != 0;
    const bool sides = open && !wrapped;
    const int stamps = int(p[4]);
    if (w < 2 || h < 2 || d < 1 || w > 1024 || h > 1024 || d > 128 ||
        w * h * d > capacity || stamps < 0 || stamps > 128 ||
        (w & (w - 1)) || (h & (h - 1)) || (d & (d - 1))) return;
    const float xscale = w / 256.0f, yscale = h / 128.0f;
    const float warmLayerTop = .095f + .162f * (1 - p[15]);
    const float windSpeed = std::sqrt(p[5] * p[5] + p[6] * p[6]);
    const auto* old = states[side];
    auto* next = states[side ^ 1];
    auto id = [=](int x, int y, int z) {
        return ((sides ? limit(z, d - 1) : z & (d - 1)) * h +
            (sky ? limit(y, h - 1) : y & (h - 1))) * w + (sides ? limit(x, w - 1) : x & (w - 1));
    };
    for (int z = 0; z < d; ++z) for (int y = 0; y < h; ++y) {
        const float altitude = 1.0f - float(y) / (h - 1);
        const float layerStep = 11.f / float(h - 1);
        const float layer = sky ? max(0, 1 - std::abs(altitude - p[16]) * 8) : 0;
        const float cap = sky ? clamp((p[16] - altitude) * 11 + 0.45f) : 1;
        const float legacyX = clamp((p[5] + p[19] * altitude * float(sky)) * xscale, -.8f, .8f);
        const float cold = sky ? clamp((altitude - p[18] - p[17] * .19f) * 7) : 0;
        const float cloudLayer = open && sky ? clamp((altitude - p[35]) * 24) : 1.f;
        const float warmAir = sky && !wrapped ? clamp((warmLayerTop - altitude) * 17) : 0;
        const float requestedWind = windSpeed * max(0, 1 + p[19] * altitude);
        // Compress strong winds for stable advection while preserving their direction.
        const float excessWind = max(0, requestedWind - .75f);
        const float windScale = (min(.75f, requestedWind) + .15f * excessWind / (.15f + excessWind))
            / max(.001f, windSpeed);
        const float windX = p[5] * windScale, windZ = p[6] * windScale;
        for (int x = 0; x < w; ++x) {
            const int i = (z * h + y) * w + x;
            const Cell a = old[i];
            const bool edgeX = x == 0 || x == w - 1;
            const bool edgeZ = open && (z == 0 || z == d - 1);
            const bool edge = sides && (edgeX || edgeZ);
            const float inwardX = x == 0 ? 1.f : (x == w - 1 ? -1.f : 0.f);
            const float inwardZ = z == 0 ? 1.f : (z == d - 1 ? -1.f : 0.f);
            const Cell left = old[id(x - 1, y, z)], right = old[id(x + 1, y, z)];
            const Cell near = old[id(x, y, z - 1)], far = old[id(x, y, z + 1)];
            const float ux = open ? (a.phase - .5f) * 1.30f : legacyX;
            const float uz = open ? (a.layerOffset - .5f) * 1.30f : 0.f;
            const float inflow = sides ? max(0.f, inwardX * p[5]) + max(0.f, inwardZ * p[6]) : 0;
            const Cell nx = old[id(x + (ux < 0 ? 1 : -1), y, z)];
            const Cell nz = d > 1 ? old[id(x, y, z + (uz < 0 ? 1 : -1))] : a;
            const Cell up = old[id(x, y + 1, z)];
            const Cell down = old[id(x, y - 1, z)];
            const float forcing = a.forcing;
            const float cycle = 1 + p[7] + (open ? 0.f : a.phase) - altitude * .32f * float(sky);
            const float pulse = clamp(1 - std::abs(cycle - int(cycle) - .5f) * 2);
            const float supply = .12f + .88f * pulse * pulse;
            const float thermal = max(0, a.v - .32f) * (1 - p[15]) * (0.45f + forcing) * 1.8f;
            const float legacyLift = sky ? (p[12] * forcing * (.95f - .40f * altitude) * (.24f + .70f * pulse)
                + thermal + a.lift * 2) * cap - (a.rain * .55f + p[23] * (1 - forcing) * 3) : 0;
            const float buoyancy = (a.lift * (1.5f - p[15]) * 2.2f + (up.forcing - down.forcing) * .45f)
                * cap - a.rain * .50f;
            const float uy = clamp(open ? buoyancy : (sky ? legacyLift * yscale : -p[6] * xscale), -.65f, .65f);
            const Cell ny = uy >= 0 ? up : down;
            const float mix = p[9] * .18f;
            const float wx = std::abs(ux) * .55f, wy = std::abs(uy) * .62f, wz = std::abs(uz) * .45f;
            auto transport = [&](float Cell::*value) {
                const float at = a.*value;
                return at + wx * (nx.*value - at) + wy * (ny.*value - at) + wz * (nz.*value - at)
                    + mix * (up.*value + down.*value - 2 * at);
            };
            float westFlux = 0, eastFlux = 0, northFlux = 0, southFlux = 0, lowerFlux = 0, upperFlux = 0;
            if (wrapped) {
                auto face = [](float before, float after) { return (before + after - 1) * .10f; };
                westFlux = face(left.phase, a.phase);
                eastFlux = face(a.phase, right.phase);
                northFlux = face(near.layerOffset, a.layerOffset);
                southFlux = face(a.layerOffset, far.layerOffset);
                // Warm patches rise relative to their surroundings. The cooler air descends,
                // so the entire capped layer is not fed by a uniform upward current.
                auto vertical = [&](Cell below, Cell above, float height) {
                    const float inversion = .12f + .88f * clamp((p[16] - height) * 11 + .45f);
                    const float anomaly = (below.lift + above.lift) * .5f - (.025f + p[24] * .105f);
                    return clamp(anomaly * (1.35f - p[15]) * inversion * .9f
                        + (below.forcing - above.forcing) * .10f - (below.rain + above.rain) * .06f, -.14f, .14f);
                };
                const float halfLayer = .5f / (h - 1);
                if (y < h - 1) lowerFlux = vertical(up, a, altitude - halfLayer);
                if (y > 0) upperFlux = vertical(a, down, altitude + halfLayer);
            }
            auto moveWater = [&](float Cell::*value, bool falling = false) {
                const float at = a.*value;
                const float drift = falling ? .65f : 1.f;
                const float fromBelow = lowerFlux * drift - (falling ? .30f : 0);
                const float toAbove = upperFlux * drift - (falling && y > 0 ? .30f : 0);
                const float diffusion = falling ? 0 : .009f + p[9] * .065f;
                return at + flux(westFlux * drift, left.*value, at) - flux(eastFlux * drift, at, right.*value)
                    + flux(northFlux * drift, near.*value, at) - flux(southFlux * drift, at, far.*value)
                    + flux(fromBelow, up.*value, at) - flux(toAbove, at, down.*value)
                    + diffusion * (left.*value + right.*value + near.*value + far.*value + up.*value + down.*value - 6 * at);
            };
            const float ground = clamp(1 - altitude * 9);
            float vapour = wrapped ? moveWater(&Cell::v) : transport(&Cell::v);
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
            float localLift = open ? transport(&Cell::lift) * .988f : a.lift * .965f;
            if (open && y == h - 1) {
                float heatInput = wrapped ? supply * .68f :
                    supply * (.45f + .55f * std::abs(2.f * x / (w - 1) - 1) * std::abs(2.f * z / (d - 1) - 1));
                const float u = float(x) / (wrapped ? w : w - 1), v = float(z) / (wrapped ? d : d - 1);
                const auto seed = unsigned(p[25]);
                if (p[24] > 0) {
                    const float patch = evolving_noise(u * p[31], v * p[31], seed, wrapped ? unsigned(p[31]) : 0, p[34], .28f);
                    const float phase = p[7] + evolving_noise(u * 6, v * 6, seed ^ 7369u, wrapped ? 6 : 0, p[34], .22f);
                    const float thermalPulse = clamp(1 - std::abs(phase - int(phase) - .5f) * 2);
                    const float hot = clamp((patch - .50f) * 2.85f);
                    const float inland = wrapped ? 1 : clamp(min(min(u, 1 - u), min(v, 1 - v)) * 9);
                    heatInput += p[24] * (hot * hot * thermalPulse * inland * 2.3f - heatInput);
                }
                localLift += (1 - localLift) * p[12] * .035f * heatInput;
                if (wrapped) {
                    const float wetness = .4f + .6f * evolving_noise(u * 5, v * 5, seed ^ 19237u, 5, p[34], .15f);
                    vapour += max(0, 1 - vapour) * p[8] * wetness * (.35f + heatInput * 1.1f);
                }
            }
            float pressure = a.forcing, vx = a.phase, vz = a.layerOffset;
            if (open) {
                const float mean = (left.forcing + right.forcing + near.forcing + far.forcing) * .25f;
                const float risingBelow = y < h - 1 ? up.lift * clamp((p[16] - altitude) * 11 + .45f + layerStep) : 0;
                const float risingAbove = y > 0 ? down.lift * clamp((p[16] - altitude) * 11 + .45f - layerStep) : 0;
                const float verticalDivergence = (risingAbove - risingBelow) * (1.5f - p[15]);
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
            float cloud = boundWater(wrapped ? moveWater(&Cell::c) : transport(&Cell::c));
            float ice = boundWater(wrapped ? moveWater(&Cell::ice) : transport(&Cell::ice));
            float rain = wrapped ? boundWater(moveWater(&Cell::rain, true)) :
                (sky ? clamp(a.rain + wx * (nx.rain - a.rain) + .64f * (down.rain - a.rain)) : 0);
            const float heatEffect = open ? localLift * .14f - max(0, uy) * .36f * p[27] : 0;
            const float inversionWarmth = wrapped ? .24f + .08f * p[24] : .17f;
            const float saturation = sky ? clamp(.78f + p[17] * .16f + heatEffect - p[13] * altitude * .73f
                - layer * (open ? p[32] : .19f * p[15]) + (1 - cap) * inversionWarmth + ground * .19f, .09f, 1.f)
                : .68f - p[12] * forcing * .30f;
            const float excess = vapour - saturation;
            const float condensed = max(0, excess) * p[10] * cloudLayer;
            vapour -= condensed;
            cloud += condensed * (1 - cold);
            ice += condensed * cold;
            const float freeze = cloud * cold * .075f;
            const float melt = ice * (1 - cold) * .035f;
            cloud += melt - freeze;
            ice += freeze - melt;
            const float drying = max(0, -excess) * p[11] + warmAir * (cloud + ice) * .42f;
            const float retainedCloud = cloud * cloudLayer;
            const float retainedIce = ice * cloudLayer;
            const float dryCloud = min(retainedCloud, drying);
            const float lostCloud = cloud - retainedCloud + dryCloud;
            const float lostIce = ice - retainedIce + min(retainedIce, (drying - dryCloud) * .55f);
            cloud -= lostCloud;
            ice -= lostIce;
            vapour += lostCloud + lostIce;
            if (open) localLift += p[27] * .30f * (condensed - lostCloud - lostIce);
            const float precip = sky ? max(0, cloud - (.24f - .15f * p[20])) * p[20] * .18f : 0;
            const float icePrecip = wrapped ? max(0, ice - .20f) * p[20] * .075f : 0;
            const float rainLoss = min(rain, max(0, saturation - vapour) * .07f);
            rain = (rain + precip + icePrecip - rainLoss) * (!wrapped && y == h - 1 ? .68f : 1.0f);
            const float retained = sides ? 1 - max(0, -inwardX * ux) * .38f - max(0, -inwardZ * uz) * .38f : 1;
            next[i] = {boundWater((vapour + rainLoss) * retained), boundWater((cloud - precip) * (1 - exchange * .8f) * retained),
                boundWater((ice - icePrecip) * (1 - exchange * .45f) * retained), boundWater(rain * retained),
                clamp(localLift * retained), clamp(pressure), clamp(vx), clamp(vz)};
        }
    }
    side ^= 1;
}

const float* weather_projection(int w, int h, int d, int section, int slice) {
    const int rows = section || d == 1 ? h : d;
    for (int row = 0; row < rows; ++row) for (int x = 0; x < w; ++x) {
        const int layer = section ? slice : (d == 1 ? 0 : row);
        const int y = section || d == 1 ? row : 0;
        Cell value = states[side][(layer * h + y) * w + x];
        if (!section && d > 1) {
            for (int level = 1; level < h; ++level) {
                const Cell cell = states[side][(layer * h + level) * w + x];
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
