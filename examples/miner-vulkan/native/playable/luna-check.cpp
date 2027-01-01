#include "assets.hpp"
#include <iostream>
#include <set>

int wmain(int argc, wchar_t** argv) {
    using namespace miner;
    if (argc != 2 && !(argc == 3 && std::wstring(argv[2]) == L"--reject-raw")) return 2;
    const bool rejectRaw = argc == 3;
    try {
        hr(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED), "COM initialization");
        struct Uninit { ~Uninit() { CoUninitialize(); } } uninit;
        Atlas atlas;
        std::ofstream log;
        std::vector<Face> mesh;
        try { mesh = luna(fs::path(argv[1]), atlas, log); }
        catch (const std::exception& e) {
            if (rejectRaw && std::string(e.what()).find("requires the offline-converted GLB") != std::string::npos) {
                std::cout << "PASS: original compressed Luna rejected with rebuild diagnostic\n";
                return 0;
            }
            throw;
        }
        if (rejectRaw || mesh.size() != 5427) throw std::runtime_error("Unexpected Luna load result");
        std::set<uint32_t> rgb;
        for (const auto& face : mesh) {
            const auto u = (face.v[0].uv.u + face.v[1].uv.u + face.v[2].uv.u) / 3.f;
            const auto v = (face.v[0].uv.v + face.v[1].uv.v + face.v[2].uv.v) / 3.f;
            const int x = int(u * Atlas::side), y = int(v * Atlas::side);
            if (x < 1024 || x >= Atlas::side || y < 1024 || y >= Atlas::side)
                throw std::runtime_error("Luna triangle missing JPEG atlas coordinates");
            const auto* p = &atlas.pixels[(y * Atlas::side + x) * 4];
            if (p[3] != 255) throw std::runtime_error("Luna sampled undecoded atlas pixel");
            rgb.insert((uint32_t(p[0]) << 16) | (uint32_t(p[1]) << 8) | p[2]);
        }
        if (rgb.size() <= 16) throw std::runtime_error("Luna JPEG samples lack color variation");
        std::cout << "PASS: vertices=4049 indices=16281 triangles=5427 distinct sampled JPEG RGB=" << rgb.size() << '\n';
        return 0;
    } catch (const std::exception& e) { std::cerr << "FAIL: " << e.what() << '\n'; return 1; }
}