$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot

$Source = Join-Path $Root "extension\src"
$Manifests = Join-Path $Root "extension\manifests"
$Dist = Join-Path $Root "dist"

$Targets = @(
    "chromium",
    "firefox"
)

Write-Host ""
Write-Host "GooglePhotos Sync - Build" -ForegroundColor Cyan
Write-Host ""

foreach ($Target in $Targets) {

    $Destination = Join-Path $Dist $Target
    $Manifest = Join-Path $Manifests "$Target.json"

    Write-Host "Building $Target..." -ForegroundColor Yellow

    if (Test-Path $Destination) {
        Remove-Item $Destination -Recurse -Force
    }

    New-Item `
        -ItemType Directory `
        -Path $Destination `
        -Force | Out-Null

    Copy-Item `
        -Path "$Source\*" `
        -Destination $Destination `
        -Recurse `
        -Force

    Copy-Item `
        -Path $Manifest `
        -Destination "$Destination\manifest.json" `
        -Force

    Write-Host "  OK: $Destination" -ForegroundColor Green
}

Write-Host ""
Write-Host "Build completed." -ForegroundColor Green