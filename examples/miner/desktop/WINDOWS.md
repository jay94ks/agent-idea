# Starlight Minesweeper for Windows

## Play offline

Requires Windows 10 or 11 (x64) and the installed desktop Microsoft Edge browser in a standard Program Files location. Edge WebView2 alone is not sufficient. The game does not need Node, Go, Python, a local server, a download at startup, or an account. The launcher is unsigned; only run a ZIP from a source you trust.

1. Right-click `Starlight-Minesweeper-windows-amd64.zip` and choose **Extract All** to a local drive. Keep all extracted files together.
2. Double-click `Starlight-Minesweeper.exe`, or run `.\Starlight-Minesweeper.exe` in PowerShell from the extracted folder. It opens the bundled `index.html` in an Edge app window. No browser is bundled. Browser background activity is controlled by Edge; disconnect the machine to test completely offline.
3. Click a tile to walk to it and reveal it on arrival. Right-click or use flag mode to walk and toggle a flag. With the board focused, use WASD or arrow keys to walk, Enter to reveal, F to flag, and Space to jump. Drag to orbit, use the wheel or zoom buttons to zoom, and toggle Follow to track your explorer. Reveal every safe cell to win. On defeat, use **다시 도전** (Retry); use **새 탐사** after a win or **새 게임** during play. Close the game window to exit.

If a game file is missing, extract the ZIP again. If the launcher cannot find Edge, open the extracted `index.html` directly in an installed modern browser. This fallback plays the game but does not verify the Windows launcher.

## Build from source (PowerShell, examples/miner)

Install Go 1.22 or newer, Python 3.10 or newer, and Node.js 20 or newer to run the rules tests. The build script pins x64, disables Go downloads and CGO, and replaces the ZIP only after testing the staged archive. It does not need third-party packages.

```powershell
node --test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
py -3 desktop/package.py
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
py -3 desktop/package.py --check
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-FileHash .\dist\Starlight-Minesweeper-windows-amd64.zip -Algorithm SHA256
```

On Linux the same build and check use `python3` instead of `py -3`. The ZIP contains `Starlight-Minesweeper.exe`, the runtime files in [assets.txt](assets.txt), these instructions, and `manifest.json` with SHA-256 hashes. The offline assets include Luna's PNG portrait and SVG fallback, the ruins background, and the GLB model, loader and sidecar. No installer is generated. Rebuild the ZIP from current sources and extract into an empty folder; old ZIPs and previously extracted folders are not updated in place.

## Host selection and validation

The offline Linux sandbox had Go 1.22.2, Python 3.12.3, Node.js 20.20.2, npm 10.8.2, .NET SDK 8.0.134 and MinGW-w64 GCC 13-win32. The Go standard-library launcher was chosen because the sandbox can cross-compile a Windows GUI PE without obtaining packages. It finds Edge under Windows Program Files, resolves game assets next to the executable, and starts Edge directly with a local file URL. It does not search the current directory or PATH for Edge, use a shell, or disable browser protections.

An embedded WebView2 host would offer more control over the window, but would introduce WebView2 SDK/host integration and depend on an installed or bundled WebView2 runtime. Electron would remove the installed-Edge prerequisite but require obtaining and distributing a Windows Electron runtime and shipping a much larger ZIP. Neither alternative was built; no matching runtime has been bundled. The plain browser entry remains the simplest fallback.

The Linux sandbox can verify the ZIP, PE headers and game files but is not a Windows desktop. To verify Windows behavior, disconnect a supported Windows test machine, extract into a local folder such as `Downloads\별빛 # 100%`, and launch the EXE. Confirm Luna's portrait, name and dialogue appear with no explorer selector. Exercise Luna's movement and the camera controls, verify the first reveal is safe and occurs on arrival, place and remove a flag, win, then trigger a mine blast on a new game and confirm Retry resets the timer, flags and board. The game automatically uses its local Canvas 2D perspective backend when WebGL is unavailable; append `?renderer=software` to the extracted `index.html` file URL to exercise it explicitly. To exercise the portrait fallback, open the extracted HTML directly in a disposable copy with Luna's PNG temporarily renamed and confirm Luna's SVG appears. Record the Windows and Edge versions and each result. Repeat the EXE launch with one game file missing to confirm the launcher shows an actionable error. Browser or JavaScript tests do not substitute for this run.
