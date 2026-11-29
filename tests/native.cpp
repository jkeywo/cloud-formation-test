#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <iostream>

extern "C" void* weather_state();
extern "C" void* weather_parameters();
extern "C" void* weather_upload_state(int);
extern "C" void weather_tick();

namespace {
constexpr int width = 8, height = 8, depth = 4;
constexpr int stride = 10;

void check(bool condition, const char* message) {
    if (!condition) {
        std::cerr << message << '\n';
        std::exit(EXIT_FAILURE);
    }
}

float* cell(int x, int y, int z = 0) {
    return static_cast<float*>(weather_state()) + ((z * height + y) * width + x) * stride;
}

float* reset() {
    auto* state = static_cast<float*>(weather_upload_state(width * height * depth));
    check(state != nullptr, "Allocate a volume");
    std::fill_n(state, width * height * depth * stride, 0.0f);
    auto* p = static_cast<float*>(weather_parameters());
    std::fill_n(p, 36, 0.0f);
    p[0] = width;
    p[1] = height;
    p[2] = depth;
    p[15] = 1;
    p[16] = .98f;
    p[18] = .6f;
    p[31] = 9;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) cell(x, y, z)[5] = cell(x, y, z)[6] = cell(x, y, z)[7] = .5f;
    return p;
}
}

int main() {
    auto* p = reset();
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) cell(x, y, z)[6] = cell(x, y, z)[7] = .7f;
    auto* previous = cell(width - 1, 3, depth - 1);
    previous[0] = .5f;
    weather_tick();
    check(previous[0] == .5f && cell(width - 1, 3, depth - 1) != previous, "A tick reads the previous state");
    check(cell(0, 3, depth - 1)[0] > 0 && cell(width - 1, 3, 0)[0] > 0,
          "The wrapped volume transports water across both horizontal seams");
    float vapour = 0;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) vapour += cell(x, y, z)[0];
    check(std::abs(vapour - .5f) < 1e-6f, "Periodic transport conserves the water crossing a face");

    p = reset();
    p[10] = .3f;
    p[11] = .3f;
    p[13] = .7f;
    cell(3, 1, 1)[0] = 1.f;
    cell(3, 1, 1)[4] = .7f;
    for (int tick = 0; tick < 120; ++tick) weather_tick();
    float atmosphericWater = 0;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) atmosphericWater += cell(x,y,z)[0] + cell(x,y,z)[1] + cell(x,y,z)[2];
    check(std::abs(atmosphericWater - 1.f) < 1e-4f,
          "Wrapped transport and phase changes conserve water when evaporation and rain are off");

    p = reset();
    p[8] = .02f;
    p[12] = 2;
    weather_tick();
    check(cell(2, height - 1, 1)[0] > 0 && cell(2, height - 1, 1)[4] > 0 &&
          cell(2, height - 2, 1)[0] == 0 && cell(2, height - 2, 1)[4] == 0,
          "Evaporation and solar heating enter at the bottom layer");

    p = reset();
    p[12] = 2;
    p[24] = 1;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) cell(x, y, z)[0] = .5f;
    weather_tick();
    check(cell(3, height - 1, 1)[0] == .5f && cell(3, 0, 1)[0] == .5f,
          "A calm start has no downward airflow before the surface heats the air");

    auto saturationProfile = [](float temperature, float vapour) {
        auto* params = reset();
        params[10] = 1;
        params[13] = .65f;
        params[17] = temperature;
        for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
            for (int x = 0; x < width; ++x) cell(x, y, z)[0] = vapour;
        weather_tick();
        return std::array{cell(3, height - 1, 1)[1], cell(3, height - 4, 1)[1]};
    };
    const auto mild = saturationProfile(0, .65f);
    const auto warmer = saturationProfile(.6f, .65f);
    const auto cooler = saturationProfile(-.9f, .65f);
    const auto drier = saturationProfile(-.9f, .5f);
    check(mild[0] == 0 && mild[1] > .05f && warmer[1] == 0,
          "At the same vapour content, cooler air aloft saturates first");
    check(cooler[0] > 0 && drier[0] == 0, "The surface can develop fog when cool, moist air reaches saturation");

    auto surfaceEvaporation = [](float vapour) {
        auto* params = reset();
        params[8] = .02f;
        for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
            for (int x = 0; x < width; ++x) cell(x, y, z)[0] = vapour;
        weather_tick();
        return cell(3, height - 1, 1)[0] - vapour;
    };
    const float drySurface = surfaceEvaporation(.2f);
    const float humidSurface = surfaceEvaporation(.65f);
    check(drySurface > humidSurface && humidSurface > 0 && std::abs(surfaceEvaporation(.78f)) < 1e-6f,
          "Surface evaporation weakens as air moistens and stops at saturation");

    auto cloudProfile = [](float precipitation, float inversionStrength) {
        auto* params = reset();
        params[10] = 1;
        params[16] = 4.f / 7;
        params[20] = precipitation;
        params[32] = inversionStrength;
        cell(3, 3, 1)[0] = 1.8f;
        cell(3, 6, 1)[0] = 1.8f;
        weather_tick();
        return std::array{cell(3, 3, 1)[1], cell(3, 3, 1)[3], cell(3, 6, 1)[1]};
    };
    const auto fair = cloudProfile(0, 0);
    const auto rainy = cloudProfile(1, 0);
    const auto inverted = cloudProfile(0, .30f);
    check(fair[0] > .5f && rainy[1] > fair[1] && rainy[0] < fair[0],
          "Stronger precipitation formation transfers cloud water to rain");
    check(inverted[0] < fair[0] && inverted[2] == fair[2], "A warmer inversion reduces condensation above its base");

    auto cloudTopHeat = [](bool liquid, bool sheltered, float overheadVapour) {
        reset();
        cell(3, 3, 1)[1] = liquid ? .25f : 0;
        cell(3, 2, 1)[1] = sheltered ? .25f : 0;
        cell(3, 2, 1)[0] = overheadVapour;
        weather_tick();
        return cell(3, 3, 1)[4];
    };
    const auto exposed = cloudTopHeat(true,false,.15f);
    const auto humid = cloudTopHeat(true,false,.85f);
    check(exposed < humid && humid < 0 && cloudTopHeat(false,false,.15f) == 0 &&
          cloudTopHeat(true,true,.15f) == 0,
          "Liquid cloud cools under clear dry sky, with weaker cooling beneath moist air and no cooling under a thick cloud");
    p = reset();
    p[10] = 1;
    p[18] = .80f;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) cell(x,y,z)[0] = .75f;
    weather_tick();
    check(cell(3, 1, 1)[1] == 0 && cell(3, 1, 1)[2] > 0,
          "Cold air between ice and liquid saturation deposits ice without producing cloud droplets");

    p = reset();
    p[18] = .30f;
    p[20] = 1;
    cell(3, 2, 1)[2] = .8f;
    weather_tick();
    check(cell(3, 2, 1)[8] > .03f && cell(3, 2, 1)[3] == 0,
          "Aggregated ice forms snow in cold air");

    auto rimedHail = [](float heat) {
        auto* config = reset();
        config[15] = .1f;
        config[18] = .63f;
        auto* layer = cell(3, 2, 1);
        layer[0] = .75f;
        layer[1] = .5f;
        layer[4] = heat;
        layer[8] = .30f;
        weather_tick();
        return cell(3, 2, 1)[9];
    };
    check(rimedHail(.22f) > .02f && rimedHail(0) == 0,
          "Hail grows from frozen seeds and supercooled water in a strong updraft");

    p = reset();
    cell(3, height - 2, 1)[0] = .78f;
    cell(3, height - 2, 1)[8] = .25f;
    cell(3, height - 2, 1)[9] = .25f;
    weather_tick();
    check(cell(3, height - 2, 1)[3] > .03f && cell(3, height - 2, 1)[9] > .09f,
          "Warm air melts snow to rain while dense hail persists longer");
    float phaseWater = 0;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) {
            const auto* value = cell(x,y,z);
            phaseWater += value[0] + value[1] + value[2] + value[3] + value[8] + value[9];
        }
    check(std::abs(phaseWater - 1.28f) < 1e-5f, "Precipitation transport and melting conserve water above the surface");

    p = reset();
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) cell(x, y, z)[0] = 1.25f;
    cell(3, height - 1, 1)[3] = .5f;
    weather_tick();
    check(std::abs(cell(3, height - 1, 1)[3] - .35f) < 1e-6f && cell(3, 0, 1)[3] == 0,
          "Rain drains into the ground without wrapping vertically");

    p = reset();
    cell(3, 2, 1)[3] = .5f;
    weather_tick();
    const float waterAbove = cell(3, 2, 1)[0] + cell(3, 2, 1)[3];
    const float waterBelow = cell(3, 3, 1)[0] + cell(3, 3, 1)[3];
    check(cell(3, 3, 1)[0] > 0 && cell(3, 3, 1)[3] > 0 &&
          std::abs(waterAbove + waterBelow - .5f) < 1e-6f,
          "Rain loses water to vapour as it falls through dry air");

    auto surfaceHeat = [](float noiseTime) {
        auto* params = reset();
        params[7] = .43f;
        params[12] = 2.5f;
        params[24] = 1.f;
        params[25] = 17.f;
        params[34] = noiseTime;
        weather_tick();
        std::array<float, width * depth> heat{};
        for (int z = 0; z < depth; ++z) for (int x = 0; x < width; ++x)
            heat[z * width + x] = cell(x, height - 1, z)[4];
        return heat;
    };
    const auto early = surfaceHeat(0), late = surfaceHeat(1);
    check(early != late && late == surfaceHeat(1), "The same solar phase heats a different seeded pattern over time");
    const auto before = surfaceHeat(.999f), after = surfaceHeat(1.001f);
    for (unsigned i = 0; i < before.size(); ++i)
        check(std::abs(before[i] - after[i]) < 1e-5f, "Heating noise is continuous across time slices");
}
