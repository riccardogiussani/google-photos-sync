[CmdletBinding()]
param(
    [string] $OutputDirectory
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (!$OutputDirectory) {
    $OutputDirectory = Join-Path $root 'dist/release'
}
$output = (New-Item -ItemType Directory -Path $OutputDirectory -Force).FullName
$source = Join-Path $root 'extension/src'
$manifest = Join-Path $root 'extension/manifests/chromium.json'
$metadata = Get-Content -Raw -LiteralPath $manifest | ConvertFrom-Json
if (!$metadata.key -or $metadata.version -notmatch '\A\d+(\.\d+){1,3}\z') {
    throw 'The Chromium package needs a stable extension key and a valid version.'
}
$platform = (go env GOOS GOARCH) -join '/'
if ($LASTEXITCODE -ne 0 -or $platform -ne 'windows/amd64') {
    throw 'Use a Windows x64 Go toolchain to build this release.'
}

$staging = (New-Item -ItemType Directory -Path (Join-Path $output ('.gps-release-' + [guid]::NewGuid()))).FullName
try {
    $extension = (New-Item -ItemType Directory -Path (Join-Path $staging 'extension')).FullName
    Copy-Item -LiteralPath $manifest -Destination (Join-Path $extension 'manifest.json')
    foreach ($file in Get-ChildItem -LiteralPath $source -Recurse -File) {
        if ($file.Extension -notin '.js', '.html', '.css', '.png', '.json') {
            continue
        }
        $relative = $file.FullName.Substring($source.Length + 1)
        $destination = Join-Path $extension $relative
        New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
        Copy-Item -LiteralPath $file.FullName -Destination $destination
    }

    $extensionZip = Join-Path $staging 'GooglePhotosSyncExtension.zip'
    Compress-Archive -Path (Join-Path $extension '*') -DestinationPath $extensionZip
    $digest = (Get-FileHash -LiteralPath $extensionZip -Algorithm SHA256).Hash.ToLowerInvariant()
    $setup = Join-Path $staging 'setupGooglePhotosSync.exe'
    $flags = "-s -w -H=windowsgui -X main.extensionArchiveSHA256=$digest"
    go build -trimpath -tags setup -ldflags $flags -o $setup (Join-Path $root 'native/main.go') (Join-Path $root 'native/setup_windows.go')
    if ($LASTEXITCODE -ne 0) {
        throw 'The Windows setup build failed.'
    }

    $release = Join-Path $output "GooglePhotosSync-$($metadata.version)-Windows-x64.zip"
    Compress-Archive -LiteralPath $setup, $extensionZip -DestinationPath $release -Force
    Write-Output $release
} finally {
    $resolved = (Resolve-Path -LiteralPath $staging).Path
    if ((Split-Path -Parent $resolved) -ne (Resolve-Path -LiteralPath $output).Path -or
        (Split-Path -Leaf $resolved) -notmatch '\A\.gps-release-[0-9a-f-]{36}\z') {
        throw 'Refusing to remove a staging path outside the build output directory.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
