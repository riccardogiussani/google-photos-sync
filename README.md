# GooglePhotos Sync

GooglePhotos Sync is a browser extension for Windows that copies personal
and shared Google Photos albums to a local folder. It works with your
existing Google Photos session and keeps existing local files intact.

## How it works

The WebExtension reads the album inventory and compares it with your
local files. **Sincronizza** runs in the background and shows progress
for each album in the popup. It requests a ZIP for a new album or for
items it can identify as missing from an existing album. Files with
uncertain matches are left for review.

The extension streams each ZIP to a Go host over Native Messaging.
The host validates the archive, extracts it without overwriting local
files, and removes the temporary ZIP after successful extraction.
Albums whose names start with a year go in that year's folder.

## Install on Windows

You need Windows x64 and a current version of Brave or Chrome.
From [GitHub Releases](https://github.com/riccardogiussani/google-photos-sync/releases),
download `setup.exe` and the matching
`GooglePhotosSync-Chromium-<version>.zip`. Go is only required to build
from source.

### 1. Register the native host

Close any browsers using GooglePhotos Sync and double-click `setup.exe`.
It installs and registers the host for your Windows user at
`%LOCALAPPDATA%\GooglePhotosSync\GooglePhotosSync.exe`. The browser
starts the host when needed.

If the setup needs troubleshooting, open PowerShell in the download folder
and run this command to see any errors:

```powershell
.\setup.exe --install
```

### 2. Load the extension

1. Extract the ZIP to a folder you want to keep (e.g., `%LOCALAPPDATA%\GooglePhotosSync\extension\`).
2. Open `brave://extensions` in Brave or `chrome://extensions` in Chrome.
3. Enable **Developer mode** and select **Load unpacked**.
4. Select the extracted folder containing `manifest.json`. Keep it in place while you use the extension.

### 3. Choose a destination and sync

Open Google Photos, sign in, and open the extension popup. In
**Impostazioni**, select an existing local folder and save it. Press
**Sincronizza** and grant the requested Google export permissions if
prompted.

## Build from source

With Go 1.21 or later on Windows, run from the repository root:

```powershell
.\scripts\build.ps1
go build -trimpath -o .\dist\setup.exe .\native\main.go
```

Follow the installation steps above using the executable in `dist` and
the extension folder `dist/chromium`. For temporary testing in Firefox,
select **Load Temporary Add-on** at `about:debugging#/runtime/this-firefox`
and choose `dist/firefox/manifest.json`.

[Privacy policy](PRIVACY.md)
