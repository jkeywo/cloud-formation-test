"""Build a relocatable, content-addressed static site."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
EXPORTS = ["_weather_state", "_weather_parameters", "_weather_tick", "_weather_projection",
           "_weather_rgba", "_weather_frozen_rgba", "_weather_frozen_projection",
           "_weather_upload_state", "_weather_prepare_wrapped"]


def compile_wasm(output, sdk, *, simd=False):
    env = os.environ.copy()
    if sdk:
        sdk = sdk.resolve()
        env["EM_CONFIG"] = str(sdk / ".emscripten")
        driver = sdk / "upstream" / "emscripten" / "em++.py"
        command = [os.sys.executable, str(driver)]
    else:
        compiler = shutil.which("em++")
        if compiler is None:
            raise SystemExit("Activate Emscripten 4.0.23 or pass --sdk to an installed SDK.")
        command = [compiler]
    if simd:
        command.append("-msimd128")
    subprocess.run(command + [
        str(ROOT / "src/weather.cpp"), "-std=c++20", "-O3", "-ffp-contract=off",
        "--no-entry", "-sSTANDALONE_WASM=1", "-sINITIAL_MEMORY=33554432",
        "-sALLOW_MEMORY_GROWTH=1", "-sABORTING_MALLOC=0",
        "-sEXPORTED_FUNCTIONS=" + json.dumps(EXPORTS, separators=(",", ":")), "-o", str(output),
    ], check=True, env=env)


def package(wasm, scalar):
    web = ROOT / "web"
    assets = {path.name: path.read_text(encoding="utf-8").encode("utf-8")
              for path in web.iterdir() if path.suffix in {".js", ".css", ".wgsl"}}
    assets["cloud.wasm"] = wasm.read_bytes()
    assets["cloud-scalar.wasm"] = scalar.read_bytes()
    digest = hashlib.sha256()
    for name, data in sorted(assets.items()):
        digest.update(name.encode("utf-8") + b"\0" + hashlib.sha256(data).digest())
    release = digest.hexdigest()[:24]
    site = BUILD / "site"
    directory = site / "assets" / release
    directory.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items():
        (directory / name).write_bytes(data)
    html = (web / "index.html").read_text(encoding="utf-8").replace("@ASSETS@", f"assets/{release}")
    (site / "index.html").write_text(html, encoding="utf-8", newline="\n")
    (site / "release.json").write_text(json.dumps({"release": release}) + "\n", encoding="utf-8")
    print(f"Built {site} with release {release}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sdk", type=Path, help="Path to an installed and activated Emscripten SDK")
    parser.add_argument("--test", action="store_true", help="Run Wasm model tests before packaging")
    args = parser.parse_args()
    local_sdk = ROOT / ".tools" / "emsdk"
    sdk = args.sdk or (local_sdk if (local_sdk / ".emscripten").exists() else None)
    BUILD.mkdir(exist_ok=True)
    wasm = BUILD / "cloud.wasm"
    scalar = BUILD / "cloud-scalar.wasm"
    compile_wasm(wasm, sdk, simd=True)
    compile_wasm(scalar, sdk)
    if args.test:
        subprocess.run(["node", str(ROOT / "tests/wasm.js"), str(wasm)], check=True)
    package(wasm, scalar)


if __name__ == "__main__":
    main()
