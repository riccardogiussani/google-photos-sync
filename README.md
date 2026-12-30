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
download `GooglePhotosSync-<version>-Windows-x64.zip` and extract it.
Keep `setupGooglePhotosSync.exe` and `GooglePhotosSyncExtension.zip` in
the same folder. Go is only required to build from source.

1. Close Brave or Chrome if it is open, then double-click
   `setupGooglePhotosSync.exe`. Setup registers the host, extracts the
   extension, and opens `%LOCALAPPDATA%\GooglePhotosSync` in File Explorer.
2. Open `brave://extensions` in Brave or `chrome://extensions` in Chrome.
3. Enable **Developer mode**, choose **Load unpacked**, and select
   `%LOCALAPPDATA%\GooglePhotosSync\extension`. This is the folder named
   `extension` inside the folder opened by setup.

### Choose a destination and sync

Open Google Photos, sign in, and open the extension popup. In
**Settings** (**Impostazioni**), select an existing local folder and save
it. Press **Sync** (**Sincronizza**) and grant the Google export permissions
if prompted.

## Build from source

With Go 1.21 or later on Windows, run from the repository root:

```powershell
.\scripts\build-release.ps1
```

The script writes the release ZIP under `dist/release`.

[Privacy policy](PRIVACY.md)
