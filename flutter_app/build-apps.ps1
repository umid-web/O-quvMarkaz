# Builds the web app, APK and Windows installer.
# Run on the server laptop: powershell -ExecutionPolicy Bypass -File flutter_app\build-apps.ps1
param(
    [switch]$AssetsOnly,
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$app = $PSScriptRoot
$root = Split-Path $app -Parent
$out = if ($OutputDirectory) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory) } else {
    Join-Path (Split-Path $root -Parent) 'umidjon oquv markaz'
}
$web = Join-Path $app 'assets\web'

function Assert-Ok($step) { if ($LASTEXITCODE -ne 0) { throw "$step failed ($LASTEXITCODE)" } }

$previousApiBase = $env:VITE_API_BASE_URL
Push-Location $root
try {
    $env:VITE_API_BASE_URL = '/api'
    & npm.cmd run build -- --outDir $web --emptyOutDir
    Assert-Ok 'Web asset build'
} finally {
    $env:VITE_API_BASE_URL = $previousApiBase
    Pop-Location
}
if ($AssetsOnly) { return }

$flutter = Get-Command flutter.bat -CommandType Application -ErrorAction SilentlyContinue
if (!$flutter) { throw 'Flutter SDK topilmadi. Flutter bin papkasini PATH ga kiriting.' }
$iscc = (Get-Command ISCC.exe -CommandType Application -ErrorAction SilentlyContinue).Source
if (!$iscc) {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe')
        (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe')
    )
    $iscc = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (!$iscc) { throw 'Inno Setup 6 topilmadi. ISCC.exe yo''lini PATH ga kiriting.' }

Push-Location $app
try {
    # No SERVER_DIR: only a PC where start.bat was run starts the server.
    & $flutter.Source build apk --release; Assert-Ok 'APK build'
    & $flutter.Source build windows --release; Assert-Ok 'Windows build'
} finally { Pop-Location }

# Other PCs may not have the Visual C++ runtime installed.
$release = Join-Path $app 'build\windows\x64\runner\Release'
foreach ($dll in 'msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll') {
    Copy-Item (Join-Path $env:SystemRoot "System32\$dll") $release -Force
}

New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item "$app\build\app\outputs\flutter-apk\app-release.apk" "$out\umidjon-oquv-markaz.apk" -Force
& $iscc /Qp "/DOutDir=$out" "$app\installer.iss"; Assert-Ok 'Installer'
Get-ChildItem $out | Select-Object Name, Length, LastWriteTime
