# Two handoffs, one source revision

The commands below illustrate the arguments for an authorized operator. They require explicit host access outside the normal read-only package. Use the actual distribution and approved paths. Stop at the first failure.

## Windows source to Linux build

Confirm the named distribution using `wsl.exe --list --verbose`. In PowerShell, with an existing input file inside the granted Windows root, verify how that particular distribution resolves the path.

```powershell
$distro = 'Ubuntu'
$inputFile = (Resolve-Path -LiteralPath '.\교차 작업\first input.txt').Path
$linuxView = & wsl.exe --distribution $distro --exec wslpath -u $inputFile
if ($LASTEXITCODE -ne 0 -or !$linuxView) { throw 'No Linux mapping' }
$windowsView = & wsl.exe --distribution $distro --exec wslpath -w $linuxView
if ($LASTEXITCODE -ne 0 -or $windowsView -cne $inputFile) { throw 'Inspect the mapping' }
$expected = (Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash
$linuxHash = & wsl.exe --distribution $distro --exec sha256sum -- $linuxView
if ($LASTEXITCODE -ne 0 -or !$linuxHash -or $linuxHash.Substring(0,64) -ne $expected) { throw 'Input mismatch' }
```

This checks two views of the same file. It proves no copy or sandbox isolation. For a Linux build, stage the agreed files in a fresh native directory, validate them there and use that directory as the working directory. Use a Linux toolchain and lockfile. If a source editor saves while the build runs, compare the input manifest again and report the earlier build under its actual revision.

## Linux source to Windows runtime

For a WSL-owned game, resolve the approved Windows staging folder using the selected distribution. Map paths one argument at a time. Transfer source, scenes, project configuration and the approved assets. Check the relative path set and byte hashes before a fresh Windows import. Leave generated import caches on Windows. Record import, headless fixtures and a windowed replay as three independent results. A windowed Vulkan claim needs the observed driver and device.

Example failure sequence for the [record](../files/verification.json) follows. The source is A at copy time. Windows imports A. The Executor saves B before a reviewer receives the trace. The trace remains evidence for A only. Stage B separately and repeat affected checks. Return a short, redacted observation and digest to the owner. Never overwrite B with the older testing copy.
