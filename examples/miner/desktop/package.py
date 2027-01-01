"""Build and verify the portable Windows ZIP using only local toolchains."""

import argparse
import base64
import binascii
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import struct
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


DESKTOP = Path(__file__).resolve().parent
ROOT = DESKTOP.parent
ARCHIVE = ROOT / "dist" / "Starlight-Minesweeper-windows-amd64.zip"
EXE = "Starlight-Minesweeper.exe"
MANIFEST = "manifest.json"
PORTRAIT_PNG = "assets/luna-v3.png"
PORTRAIT_FALLBACK = "explorer-luna.svg"
RUINS_PNG = "assets/ruins-v3.png"
ART = {PORTRAIT_PNG, PORTRAIT_FALLBACK, RUINS_PNG}
MODEL = "assets/luna.glb"
MODEL_SIDECAR = "assets/luna.glb.js"
MODEL_SCRIPTS = ["assets/agent-glb.js", MODEL_SIDECAR, "luna-avatar.js"]
MODEL_RUNTIME = {MODEL, *MODEL_SCRIPTS}
SLICER = "mesh-slicer.js"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def asset_names():
    names = (DESKTOP / "assets.txt").read_text(encoding="utf-8").split()
    require(len(names) == len(set(names)) and (ART | MODEL_RUNTIME | {SLICER}) <= set(names) and all(
        name in ART | MODEL_RUNTIME or re.fullmatch(r"[a-z0-9-]+\.(html|css|js)", name) for name in names
    ), "invalid asset allowlist")
    return names


class References(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = set()
        self.scripts = []

    def handle_starttag(self, tag, attrs):
        require(tag not in {"base", "iframe"}, f"unsupported entry tag: {tag}")
        self.files.update(value for key, value in attrs if key in {"src", "href"})
        if tag == "script" and "src" in dict(attrs):
            self.scripts.append(attrs)


def verify_model_sidecar(sidecar, model):
    match = re.fullmatch(
        rb'\s*\(\s*globalThis\s*\.\s*__agentModels\s*\?\?=\s*\{\s*\}\s*\)'
        rb'\s*\[\s*"assets/luna\.glb"\s*\]\s*=\s*"([A-Za-z0-9+/]+={0,2})"\s*;\s*',
        sidecar,
    )
    require(match is not None, "invalid Luna GLB sidecar registration")
    payload = match.group(1)
    try:
        decoded = base64.b64decode(payload, validate=True)
    except binascii.Error as exc:
        raise ValueError("invalid Luna GLB sidecar base64") from exc
    require(base64.b64encode(decoded) == payload, "non-canonical Luna GLB sidecar base64")
    require(decoded == model, "Luna GLB sidecar bytes differ from assets/luna.glb")


def verify_assets(files, names):
    refs = References()
    refs.feed(files["index.html"].decode("utf-8"))
    scripts = [dict(attrs)["src"] for attrs in refs.scripts]
    order = MODEL_SCRIPTS + ["ui.js"]
    require(all(scripts.count(path) == 1 for path in [*order, SLICER]) and
            [path for path in scripts if path in order] == order and
            scripts.index(SLICER) < scripts.index("luna-avatar.js") and
            all(dict(attrs).keys().isdisjoint({"async", "defer", "type"})
                for attrs in refs.scripts if dict(attrs)["src"] in [*order, SLICER]),
            "Luna runtime and slicer must load once in classic script order")
    source = files["luna-avatar.js"].decode("utf-8")
    require(re.findall(r'\bAgentGLB\.load\("([^"]+)"\)', source) == [MODEL], "Luna GLB reference mismatch")
    model = files[MODEL]
    require(len(model) >= 12 and struct.unpack_from("<4sII", model) == (b"glTF", 2, len(model)),
            "invalid Luna GLB header")
    verify_model_sidecar(files[MODEL_SIDECAR], model)
    require(all(files[path].strip() for path in [*MODEL_SCRIPTS, SLICER]), "empty Luna runtime script")
    refs.files.add(MODEL)
    ui = files["ui.js"].decode("utf-8")
    portrait_paths = re.findall(r"\bportrait\.src\s*=\s*asset\(\s*['\"]([^'\"]+)['\"]\s*\)", ui)
    require(sorted(portrait_paths) == sorted([PORTRAIT_PNG, PORTRAIT_FALLBACK]),
            f"runtime Luna portrait references mismatch: {portrait_paths}")
    ruins_paths = re.findall(r"\bconst\s+ruins\s*=\s*['\"]([^'\"]+)['\"]", ui)
    require(ruins_paths == [RUINS_PNG], f"runtime ruins reference mismatch: {ruins_paths}")
    refs.files.update(portrait_paths + ruins_paths)
    require(refs.files == set(names) - {"index.html"}, f"runtime reference mismatch: {refs.files}")
    for name in names:
        if name.endswith((".css", ".svg")):
            source = files[name].decode("utf-8")
            for ref in re.findall(r"url\(\s*['\"]?([^)'\"\s]+)", source, re.IGNORECASE):
                require(ref.startswith("#") or ref in files, f"unbundled URL in {name}: {ref}")


def verify_pe(data):
    require(data[:2] == b"MZ", "launcher lacks DOS header")
    (header,) = struct.unpack_from("<I", data, 0x3C)
    require(data[header:header + 4] == b"PE\0\0", "launcher lacks PE signature")
    require(struct.unpack_from("<H", data, header + 4)[0] == 0x8664, "launcher is not AMD64")
    require(struct.unpack_from("<H", data, header + 24)[0] == 0x20B, "launcher is not PE32+")
    require(struct.unpack_from("<H", data, header + 24 + 68)[0] == 2, "launcher is not Windows GUI")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def manifest(files):
    return {"target": "windows/amd64", "entry": EXE, "page": "index.html",
            "sha256": {name: sha(data) for name, data in files.items()}}


def verify_archive(path, names):
    with ZipFile(path) as zip_file:
        require(sorted(zip_file.namelist()) == sorted([*names, EXE, MANIFEST, "WINDOWS.md"]),
                "archive entries differ from allowlist")
        require(zip_file.testzip() is None, "archive failed CRC check")
        with TemporaryDirectory(prefix="Starlight 별빛 # ") as folder:
            zip_file.extractall(folder)
            files = {name: (Path(folder) / name).read_bytes()
                     for name in [*names, EXE, "WINDOWS.md"]}
            recorded = json.loads((Path(folder) / MANIFEST).read_bytes())
            require(recorded == manifest(files), "extracted files do not match manifest")
    verify_pe(files[EXE])
    verify_assets(files, names)
    sources = {name: ROOT / name for name in names}
    sources["WINDOWS.md"] = DESKTOP / "WINDOWS.md"
    for name, source in sources.items():
        require(files[name] == source.read_bytes(), f"stale packaged file: {name}")


def build(names):
    files = {name: (ROOT / name).read_bytes() for name in names}
    files["WINDOWS.md"] = (DESKTOP / "WINDOWS.md").read_bytes()
    verify_assets(files, names)
    ARCHIVE.parent.mkdir(exist_ok=True)
    # Scratch output is on the destination filesystem for atomic publication.
    with TemporaryDirectory(prefix="starlight-", dir=ARCHIVE.parent) as folder:
        exe = Path(folder) / EXE
        env = dict(os.environ, GOOS="windows", GOARCH="amd64", GOAMD64="v1", CGO_ENABLED="0",
                   GO111MODULE="off", GOPROXY="off", GOSUMDB="off", GOTOOLCHAIN="local", GOFLAGS="", GOENV="off")
        subprocess.run(["go", "build", "-trimpath", "-buildvcs=false", "-ldflags=-H=windowsgui -s -w",
                        "-o", str(exe), "./desktop"], cwd=ROOT, env=env, check=True)
        files[EXE] = exe.read_bytes()
        files[MANIFEST] = (json.dumps(manifest(files), indent=2, sort_keys=True) + "\n").encode("utf-8")
        staged = Path(folder) / ARCHIVE.name
        with ZipFile(staged, "w") as zip_file:
            for name, data in sorted(files.items()):
                zip_file.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED, compresslevel=9)
        verify_archive(staged, names)
        staged.replace(ARCHIVE)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify the existing ZIP without rebuilding")
    args = parser.parse_args()
    names = asset_names()
    if args.check:
        verify_archive(ARCHIVE, names)
    else:
        build(names)
    print(f"Verified AMD64 Windows GUI PE and {len(names)} runtime assets, including Luna's portrait, fallback and ruins")
    print(f"{ARCHIVE.relative_to(ROOT)} ({ARCHIVE.stat().st_size} bytes)")
    print(f"SHA-256 {sha(ARCHIVE.read_bytes())}")


if __name__ == "__main__":
    main()
