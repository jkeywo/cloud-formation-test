#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <iostream>

extern "C" void* weather_state();
extern "C" void* weather_parameters();
extern "C" void* weather_brushes();
extern "C" void weather_tick();
extern "C" const float* weather_projection(int, int, int, int, int);

namespace {
constexpr int width = 8, height = 8, depth = 4;
constexpr int stride = 8;

void check(bool condition, const char* message) {
    if (!condition) {
        std::cerr << message << '\n';
        std::exit(EXIT_FAILURE);
    }
}

float* cell(int x, int y, int z = 0) {
    return static_cast<float*>(weather_state()) + ((z * height + y) * width + x) * stride;
}

float* reset(int layers, bool sky) {
    std::fill_n(cell(0, 0), width * height * layers * stride, 0.0f);
    auto* p = static_cast<float*>(weather_parameters());
    std::fill_n(p, 36, 0.0f);
    p[0] = width;
    p[1] = height;
    p[2] = layers;
    p[3] = sky;
    p[14] = .075f;
    p[15] = 1;
    p[16] = .98f;
    p[18] = .6f;
    p[29] = 1;
    p[31] = 9;
    if (layers > 1) for (int z = 0; z < layers; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) cell(x, y, z)[5] = cell(x, y, z)[6] = cell(x, y, z)[7] = .5f;
    return p;
}
}

int main() {
    auto* p = reset(1, false);
    cell(0, 0)[0] = .5f;
    p[5] = -1;
    p[6] = -1;
    auto* previous = cell(0, 0);
    weather_tick();
    check(previous[0] == .5f && cell(0, 0) != previous, "A tick reads the previous state");
    check(cell(7, 0)[0] > 0 && cell(0, 7)[0] > 0, "Flat Satellite wraps both axes");

    p = reset(depth, true);
    cell(0, 0)[1] = .5f;
    cell(2, 2)[3] = .8f;
    p[6] = -1;
    weather_tick();
    check(cell(0, 0, depth - 1)[1] == 0 && cell(0, height - 1)[1] == 0,
          "Open boundaries do not teletransport condensate across the volume");
    check(cell(0, 0)[2] > 0, "Liquid freezes in a cold cell");
    check(cell(2, 3)[3] > cell(2, 2)[3], "Rain falls into the cell below");
    const float* image = weather_projection(width, height, depth, 0, 0);
    check(image[2 * 4 + 3] == cell(2, 3)[3], "Satellite projects rain across altitude");

    p = reset(1, true);
    p[4] = 1;
    p[10] = 1;
    p[13] = 1;
    const float stamp[] = {.4375f, .1875f, .5f, .1f, .15f, 1, 0, 0};
    std::copy_n(stamp, 8, static_cast<float*>(weather_brushes()));
    weather_tick();
    check(cell(3, 1)[2] > .5f && cell(0, 1)[0] == 0, "Moisture condenses only within the brush footprint");
    p[11] = 1;
    static_cast<float*>(weather_brushes())[6] = 1;
    const float ice = cell(3, 1)[2];
    weather_tick();
    check(cell(3, 1)[2] < ice, "Dry air erodes an ice cloud");

    p = reset(depth, true);
    p[33] = 1;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) cell(x, y, z)[6] = cell(x, y, z)[7] = .7f;
    cell(width - 1, 3, depth - 1)[0] = .5f;
    weather_tick();
    check(cell(0, 3, depth - 1)[0] > 0 && cell(width - 1, 3, 0)[0] > 0,
          "The wrapped volume transports water across both horizontal seams");
    float vapour = 0;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) vapour += cell(x, y, z)[0];
    check(std::abs(vapour - .5f) < 1e-6f, "Periodic transport conserves the water crossing a face");

    p = reset(depth, true);
    p[33] = 1;
    p[10] = .3f;
    p[11] = .3f;
    p[13] = .7f;
    p[23] = .03f;
    cell(3, 1, 1)[0] = 1.f;
    cell(3, 1, 1)[4] = .7f;
    for (int tick = 0; tick < 120; ++tick) weather_tick();
    float atmosphericWater = 0;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) atmosphericWater += cell(x,y,z)[0] + cell(x,y,z)[1] + cell(x,y,z)[2];
    check(std::abs(atmosphericWater - 1.f) < 1e-4f,
          "Wrapped transport and phase changes conserve water when evaporation and rain are off");

    p = reset(depth, true);
    p[33] = 1;
    p[8] = .02f;
    p[12] = 2;
    weather_tick();
    check(cell(2, height - 1, 1)[0] > 0 && cell(2, height - 1, 1)[4] > 0 &&
          cell(2, height - 2, 1)[0] == 0 && cell(2, height - 2, 1)[4] == 0,
          "Evaporation and solar heating enter at the bottom layer");

    p = reset(depth, true);
    p[33] = 1;
    p[10] = .5f;
    cell(3, height - 1, 1)[0] = 1.8f;
    cell(3, height - 1, 1)[1] = .3f;
    cell(3, height - 1, 1)[2] = .2f;
    cell(3, height - 4, 1)[0] = 1.8f;
    weather_tick();
    check(cell(3, height - 1, 1)[1] == 0 && cell(3, height - 1, 1)[2] == 0 &&
          cell(3, height - 1, 1)[0] > 1.8f && cell(3, height - 4, 1)[1] > .2f,
          "Moist air forms cloud aloft and near-surface condensate returns to vapour");

    p = reset(depth, true);
    p[33] = 1;
    for (int z = 0; z < depth; ++z) for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) cell(x, y, z)[0] = 1.25f;
    cell(3, height - 1, 1)[3] = .5f;
    weather_tick();
    check(std::abs(cell(3, height - 1, 1)[3] - .35f) < 1e-6f && cell(3, 0, 1)[3] == 0,
          "Rain drains into the ground without wrapping vertically");

    auto surfaceHeat = [](float noiseTime) {
        auto* params = reset(depth, true);
        params[7] = .43f;
        params[12] = 2.5f;
        params[24] = 1.f;
        params[25] = 17.f;
        params[33] = 1.f;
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
