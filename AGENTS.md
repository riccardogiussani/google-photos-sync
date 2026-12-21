# AGENTS.md

## 1. Project objective

Develop a cross-browser extension for incremental,
non-destructive synchronization of personal Google
Photos albums to local Windows directories.

## 2. Technology stack

- JavaScript ES6+
- HTML5
- CSS3
- WebExtensions API
- Chromium Manifest V3
- Firefox Manifest V3
- Python 3.11+ for the planned native host
- SQLite for persistent synchronization state
- PowerShell for Windows build and installation scripts

Avoid external dependencies unless explicitly justified.

## 3. Environment

Repository:

    C:\Users\ricca\Repo\browser-extensions\GooglePhotos Sync

Default synchronization root:

    C:\Users\ricca\Pictures

Target operating system:

    Windows

Target browsers:

- Google Chrome
- Microsoft Edge
- Chromium-compatible browsers
- Mozilla Firefox

## 4. Synchronization rules

- Synchronization is unidirectional.
- Google Photos is the remote source.
- Local directories are the destination.
- Album names must match local directory names.
- Existing directories must be supported.
- Missing directories must be created.
- Only missing media should be downloaded.
- Never automatically delete local files.
- Never silently overwrite existing files.
- Preserve original filenames whenever possible.
- Report naming conflicts explicitly.
- Handle invalid Windows directory names safely.

## 5. Media requirements

- Support photographs and videos.
- Prefer original media quality when available.
- Never recompress downloaded files.
- Preserve embedded EXIF, XMP and video metadata.
- Preserve additional accessible metadata in sidecars.
- Verify file integrity before marking downloads complete.

## 6. Identity and deduplication

Do not rely exclusively on filenames.

Prefer the following identifiers:

1. Stable remote media identifier.
2. SHA-256 content hash.
3. Filename, size and capture timestamp.

Distinguish remote identity from local file identity.

## 7. Security

- Do not extract or store authentication cookies.
- Do not store Google account passwords.
- Use the existing authenticated browser session.
- Request minimum browser permissions.
- Validate all native messaging inputs.
- Prevent path traversal.
- Restrict native filesystem access to the configured root.
- Never log authentication tokens or sensitive credentials.

## 8. Browser compatibility

Keep browser-specific code isolated.

Maintain separate manifests for Chromium and Firefox.

Share application logic between both distributions.

Do not rely exclusively on Chromium-specific filesystem
APIs.

## 9. Development workflow

For each feature:

1. Define requirements.
2. Define implementation plan.
3. Implement.
4. Test.
5. Document results and limitations.

Do not claim successful integration without testing.

## 10. Development priorities

1. Validate remote album discovery.
2. Validate complete media enumeration.
3. Validate original media download.
4. Validate metadata preservation.
5. Implement Native Messaging.
6. Implement local filesystem scanning.
7. Implement incremental synchronization.
8. Implement synchronization dashboard.
9. Implement scheduling.

## 11. Generated files

The dist directory contains generated browser packages.

Do not edit generated files directly.

Modify source files and rebuild the extension.

## 12. Known limitations

The official Google Photos Library API cannot be used
to enumerate arbitrary personal albums.

The Google Photos web interface is not a stable public
programming interface.

Browser-based discovery must be treated as experimental.