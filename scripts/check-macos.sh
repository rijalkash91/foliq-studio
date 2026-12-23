#!/bin/bash
# V0.2.1 — Read-only macOS checks. Run with bash scripts/check-macos.sh
# Follow with npm ci (if needed), npm test, npm run build, then
# npm run tauri -- build --no-bundle to verify the production binary.
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)" != Darwin ]; then
  echo "Requires macOS. Run on the target Mac."
  exit 2
fi
echo "macOS $(sw_vers -productVersion) / $(uname -m)"
errors=0
check() {
  label=$1
  shift
  if output=$("$@" 2>&1); then
    printf 'PASS %s  %s\n' "$label" "$output"
  else
    printf 'FAIL %s  %s\n' "$label" "$output"
    errors=$((errors+1))
  fi
}
check "Developer tools" xcode-select -p
check "macOS SDK" xcrun --sdk macosx --show-sdk-version
check "Clang" xcrun --find clang
check Node node -v
check npm npm -v
check Rust rustc -vV
check Cargo cargo -V
check "Local Tauri CLI (npm ci if missing)" ./node_modules/.bin/tauri --version
check "Desktop configuration" node -e '
const c = require("./src-tauri/tauri.conf.json")
if (c.build?.frontendDist !== "../dist") throw Error("Check bundled frontend path")
console.log(c.productName, c.version, "frontend:", c.build.frontendDist)
console.log("Installer packaging:", c.bundle?.active ? "enabled" : "disabled (expected before V0.2.5)")
'
echo "$errors failed checks. Compilation and offline testing are separate steps."
[ "$errors" -eq 0 ]
