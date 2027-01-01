#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
run=$(mktemp -d evidence.XXXXXXXX)
printf 'Evidence directory: %s\n' "$run"
export VK_INSTANCE_LAYERS=VK_LAYER_KHRONOS_validation
vulkaninfo --summary 2>&1 | tee "$run/devices.log"
grep -q VK_LAYER_KHRONOS_validation "$run/devices.log"
make -B render tile.vert.spv tile.frag.spv 2>&1 | tee "$run/build.log"
cp render tile.vert.spv tile.frag.spv "$run/"
cd "$run"
{
    node ../export.cjs || exit 1
    for state in before after; do
        ./render "$state.board" "$state.ppm" || exit 1
    done
    python3 ../check.py
} 2>&1 | tee run.log
if grep -Ei 'validation error|VUID-|failed to load layer' run.log; then
    echo 'Validation failure; inspect run.log' >&2
    exit 1
fi
grep -E '^device=.+ type=.+ backend=(software|hardware-reported|virtual/unknown) driverVersion=[0-9]+ API=' run.log > selection.log
test "$(wc -l < selection.log)" -eq 2
test "$(sort -u selection.log | wc -l)" -eq 1
for state in before after; do
    grep -Fxq "readback=$state.ppm extent=240x192" run.log
done
grep -Fxq 'pixel checks PASS' run.log
sha256sum *.board *.ppm *.log render *.spv > SHA256SUMS
echo 'Evidence collected. Review selection.log against devices.log before classifying acceleration.'