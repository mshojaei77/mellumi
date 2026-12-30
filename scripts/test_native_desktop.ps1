param(
    [string]$ApplicationPath,
    [string]$ArtifactsPath
)

$ErrorActionPreference = "Stop"
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

function Get-FreeLocalPort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        return [int]$listener.LocalEndpoint.Port
    }
    finally {
        $listener.Stop()
    }
}

if (-not $ApplicationPath) {
    $ApplicationPath = Join-Path $repositoryRoot "desktop\src-tauri\target\release\desktop.exe"
}
$ApplicationPath = (Resolve-Path -LiteralPath $ApplicationPath).Path
if (-not (Test-Path -LiteralPath $ApplicationPath -PathType Leaf)) {
    throw "Application executable not found: $ApplicationPath"
}

$tauriDriver = Get-Command tauri-driver -ErrorAction SilentlyContinue
if (-not $tauriDriver) {
    $cargoDriver = Join-Path $HOME ".cargo\bin\tauri-driver.exe"
    if (Test-Path -LiteralPath $cargoDriver) {
        $tauriDriverPath = $cargoDriver
    }
    else {
        throw "tauri-driver is required. Install it with: cargo install tauri-driver --locked"
    }
}
else {
    $tauriDriverPath = $tauriDriver.Source
}

$edgeCandidates = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe"
)
$edgePath = $edgeCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $edgePath) {
    throw "A stable Microsoft Edge installation was not found."
}
$edgeVersion = (Get-Item -LiteralPath $edgePath).VersionInfo.ProductVersion
if (-not $edgeVersion) {
    throw "Could not read the installed Microsoft Edge version."
}

$driverRoot = Join-Path $env:LOCALAPPDATA "Temp\opencode\reactor-webdriver\$edgeVersion"
$nativeDriverPath = Join-Path $driverRoot "msedgedriver.exe"
if (-not (Test-Path -LiteralPath $nativeDriverPath -PathType Leaf)) {
    New-Item -ItemType Directory -Force -Path $driverRoot | Out-Null
    $archive = Join-Path $driverRoot "edgedriver_win64.zip"
    Invoke-WebRequest `
        -Uri "https://msedgedriver.microsoft.com/$edgeVersion/edgedriver_win64.zip" `
        -OutFile $archive `
        -TimeoutSec 120
    Expand-Archive -LiteralPath $archive -DestinationPath $driverRoot -Force
}
if (-not (Test-Path -LiteralPath $nativeDriverPath -PathType Leaf)) {
    throw "The matching Microsoft EdgeDriver was not extracted to $nativeDriverPath"
}

$runId = "$(Get-Date -Format 'yyyyMMdd-HHmmssfff')-$([guid]::NewGuid().ToString('N').Substring(0, 8))"
$runRoot = Join-Path $repositoryRoot "build\native-e2e\$runId"
$profileRoot = Join-Path $runRoot "profile"
$webView2DataDir = Join-Path $profileRoot "webview2"
$driverPort = Get-FreeLocalPort
do {
    $nativeDriverPort = Get-FreeLocalPort
} while ($nativeDriverPort -eq $driverPort)
if (-not $ArtifactsPath) {
    $ArtifactsPath = Join-Path $runRoot "screenshots"
}
New-Item -ItemType Directory -Force -Path $profileRoot, $ArtifactsPath | Out-Null

$envNames = @(
    "REACTOR_TEST_DATA_DIR",
    "REACTOR_TEST_APP",
    "REACTOR_TEST_ARTIFACTS",
    "REACTOR_TEST_TAURI_DRIVER",
    "REACTOR_TEST_EDGE_DRIVER",
    "REACTOR_TEST_PORT",
    "REACTOR_TEST_NATIVE_PORT",
    "REACTOR_TEST_WEBVIEW_DATA_DIR"
)
$originalEnvironment = @{}
foreach ($name in $envNames) {
    $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
}

try {
    $env:REACTOR_TEST_DATA_DIR = Join-Path $profileRoot "reactor-data"
    New-Item -ItemType Directory -Force -Path $env:REACTOR_TEST_DATA_DIR | Out-Null
    $env:REACTOR_TEST_WEBVIEW_DATA_DIR = $webView2DataDir
    $env:REACTOR_TEST_APP = $ApplicationPath
    $env:REACTOR_TEST_ARTIFACTS = (Resolve-Path -LiteralPath $ArtifactsPath).Path
    $env:REACTOR_TEST_TAURI_DRIVER = $tauriDriverPath
    $env:REACTOR_TEST_EDGE_DRIVER = $nativeDriverPath
    $env:REACTOR_TEST_PORT = [string]$driverPort
    $env:REACTOR_TEST_NATIVE_PORT = [string]$nativeDriverPort

    Push-Location (Join-Path $repositoryRoot "desktop")
    try {
        node --test tests/native-app.e2e.mjs
        if ($LASTEXITCODE -ne 0) {
            throw "Native desktop tests exited with code $LASTEXITCODE. Artifacts: $ArtifactsPath"
        }
    }
    finally {
        Pop-Location
    }

    if (-not (Test-Path -LiteralPath $webView2DataDir -PathType Container)) {
        throw "The native app did not create its isolated WebView2 profile; user data was not verified as isolated."
    }
}
finally {
    foreach ($name in $envNames) {
        [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name], "Process")
    }
}

Write-Output "Native test screenshots and isolated profile: $runRoot"
