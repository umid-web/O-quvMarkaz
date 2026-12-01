# Builds the web app, APK and Windows installer.
# Run on the server laptop: powershell -ExecutionPolicy Bypass -File flutter_app\build-apps.ps1
$ErrorActionPreference = 'Stop'
$app = $PSScriptRoot
$root = Split-Path $app -Parent
$out = Join-Path (Split-Path $root -Parent) 'umidjon oquv markaz'
$iscc = Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'

function Assert-Ok($step) { if ($LASTEXITCODE -ne 0) { throw "$step failed ($LASTEXITCODE)" } }

Push-Location $root
try {
    & npm.cmd run build; Assert-Ok 'Web build'
} finally { Pop-Location }

# Old hashed files must not stay in the bundle.
$web = Join-Path $app 'assets\web'
New-Item -ItemType Directory -Force $web | Out-Null
Remove-Item "$web\*" -Recurse -Force -Confirm:$false
Copy-Item "$root\Front-end\dist\*" $web -Recurse

Push-Location $app
try {
    # Phones and other PCs do not have this folder, so they look for the server on Wi-Fi.
    $define = '--dart-define=SERVER_DIR=' + $root.Replace('\', '/')
    & flutter.bat build apk --release; Assert-Ok 'APK build'
    & flutter.bat build windows --release $define; Assert-Ok 'Windows build'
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
