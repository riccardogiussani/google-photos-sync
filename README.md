# GooglePhotos Sync

A cross-browser extension for incremental synchronization
of Google Photos albums to local Windows directories.

**Current version: 0.5.3 (pending runtime validation)**

## Objectives

- Discover personal and shared Google Photos albums.
- Download photos and videos.
- Synchronize existing local directories incrementally.
- Preserve original media quality and available metadata.
- Avoid duplicate downloads.
- Automatically organize albums by year.
- Support Chromium-based browsers and Firefox.
- Never delete local files automatically.

## Supported features

| Feature | Status |
| --- | --- |
| Album discovery | Implemented, experimental |
| Album inventory scanning | Implemented |
| Original filename resolution | Implemented |
| Local filesystem scanning | Implemented |
| Incremental photo synchronization | Implemented |
| SHA-256 integrity verification | Implemented |
| Duplicate download prevention | Implemented |
| Year-based album organization | Implemented |
| Configurable synchronization root | Implemented |
| Video synchronization | Planned |
| RAW synchronization | Planned |
| Automated periodic synchronization | Planned |
| Large file transfers | Planned |

## Supported media formats

| Format | Synchronization |
| --- | --- |
| JPEG / JPG | Supported |
| HEIC | Supported |
| HEIF | Supported |
| PNG | Supported |
| GIF | Supported |
| WebP | Supported |
| AVIF | Supported |
| TIFF | Supported |
| RAW | Not supported |
| MP4 / MOV | Not supported |

Non-JPEG synchronization requires an accessible original
resource in Google Photos item metadata.

The native host validates the received file signature before
writing the file. Live validation of original resource retrieval
is still required for the different supported formats.

The current transfer limit is 24 MiB per photo.

## Default configuration

The default local synchronization root is:

    %USERPROFILE%\Pictures

For example:

    C:\Users\ricca\Pictures

The synchronization root can be changed through the extension
settings. The selected directory must already exist.

## Local directory organization

Each Google Photos album is mapped to a local directory
with the same name.

Starting from version 0.4.4, albums whose names begin with
a four-digit year between 2000 and 2099 are automatically
organized into year-based parent directories.

### Examples

| Google Photos album | Relative local directory |
| --- | --- |
| 2026 Natale | 2026/2026 Natale/ |
| 2026 Estate | 2026/2026 Estate/ |
| 2025 - Spagna | 2025/2025 - Spagna/ |
| 2024 Roma | 2024/2024 Roma/ |
| 2024Roma | 2024/2024Roma/ |
| The Office | The Office/ |
| Vacanze 2025 | Vacanze 2025/ |
| 1999 Album | 1999 Album/ |

Example directory structure:

```text
Pictures/
├── 2026/
│   ├── 2026 Natale/
│   │   ├── IMG_0001.jpg
│   │   └── IMG_0002.heic
│   └── 2026 Estate/
├── 2025/
│   └── 2025 - Spagna/
├── 2024/
│   └── 2024 Roma/
└── The Office/
```

### Year detection rules

The album name must begin with a year matching:

```regex
^20[0-9]{2}(?![0-9])
```

- Supported years range from 2000 to 2099.
- The year must appear at the beginning of the album name.
- A separator after the year is not required.
- The original album name is preserved.
- Names beginning with five or more consecutive digits
  do not match the rule.
- Albums without a matching year retain the previous
  directory organization.

Year-based directories are created only when saving media.
Read-only inventory operations do not create directories.

The same destination resolution logic is used for listing,
probing and saving local files.

### Migration from previous versions

Version 0.4.4 does not automatically move previously
synchronized albums.

For example, an existing album located at:

    Pictures\2025 - Spagna\

must be manually moved to:

    Pictures\2025\2025 - Spagna\

Otherwise, the extension may report its media as missing
and download them again.

Before migrating:

1. Stop active synchronization operations.
2. Close the extension report.
3. Create the appropriate year directory.
4. Move the existing album directory into it.
5. Reopen the library preview and verify the comparison.

If the destination already exists, inspect both directories
before moving or merging files.

No existing local files are automatically deleted,
overwritten or relocated by the year-based organization logic.

## Architecture

The project consists of two components:

1. Browser extension written in JavaScript.
2. Windows Native Messaging Host written in Go.

```text
Google Photos web interface
            |
            v
Browser content scripts
            |
            v
Album discovery and media inventory
            |
            v
Metadata and filename resolution
            |
            v
Library preview and synchronization
            |
            v
Native Messaging Host
            |
            v
Filesystem and integrity verification
            |
            v
Local synchronization directory
```

### Browser extension

The browser extension interacts with the authenticated
Google Photos web interface.

Its responsibilities include:

- Album discovery.
- Media inventory acquisition.
- Network response observation.
- Original filename resolution.
- Remote resource identification.
- Library preview.
- Synchronization orchestration.
- Media retrieval.
- Synchronization receipt management.

### Native Messaging Host

The Windows host handles:

- Persistent synchronization root configuration.
- Local filesystem operations.
- Year-based album directory resolution.
- Local inventory enumeration.
- File existence checks.
- SHA-256 digest calculation.
- Media container signature validation.
- Temporary file staging.
- Atomic file publication without replacement.

The native host identifier is:

    it.googlephotos.sync

The installed host is located at:

    %LOCALAPPDATA%\GooglePhotosSync\GooglePhotosSync.exe

The host configuration is stored in:

    %LOCALAPPDATA%\GooglePhotosSync\

Synchronization receipts are maintained in browser extension
local storage.

Removing the extension may remove its receipts.

## API limitations

Since March 31, 2025, the official Google Photos Library
API no longer provides unrestricted access to personal
albums and media created outside the application.

This project investigates browser-based interaction
with the Google Photos web interface.

The implementation relies in part on undocumented
Google Photos network responses and metadata layouts.

Changes to the Google Photos web interface may therefore
require updates to the extension.

The undocumented RPC layouts follow Google Photos Toolkit's
getBatchMediaInfo and getItemInfoExt:

https://github.com/xob0t/Google-Photos-Toolkit

## Build

### Requirements

- Windows.
- PowerShell.
- Go 1.21 or newer.
- Node.js with support for the built-in test runner.
- Firefox or a supported Chromium-based browser.

### Build the Native Messaging Host

From the repository root:

```powershell
go build -trimpath -ldflags "-s -w" `
    -o GooglePhotosSync.exe native/main.go
```

### Build the browser extensions

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build.ps1
```

Generated extension directories:

```text
dist/
├── chromium/
└── firefox/
```

## Installation

### Native Messaging Host

Close the browsers before installing or updating the host.

From the repository root:

```powershell
.\GooglePhotosSync.exe --install
```

The executable registers Native Messaging for the
current Windows user.

The Chromium build uses a stable extension ID for
Native Messaging registration.

### Install on Chromium

1. Open chrome://extensions or edge://extensions.
2. Enable Developer Mode.
3. Select Load unpacked.
4. Select dist/chromium.

### Install on Firefox

1. Open about:debugging.
2. Select This Firefox.
3. Select Load Temporary Add-on.
4. Select dist/firefox/manifest.json.

### Initial configuration

1. Install the Native Messaging Host.
2. Install or reload the browser extension.
3. Open the extension settings.
4. Enter an existing synchronization root directory.
5. Save the configuration.
6. Open Google Photos while signed in.

### Updating an existing installation

When updating the extension:

1. Stop active synchronization operations.
2. Build the new Native Messaging Host.
3. Build the browser extensions.
4. Close the browsers.
5. Install the updated Native Messaging Host.
6. Reload the browser extension.
7. Verify the extension version.
8. Verify the configured synchronization root.

Both the browser extension and Native Messaging Host
should be updated together.

## Library preview

From a signed-in Google Photos tab, open the popup
and select Anteprima libreria.

Keep the report tab open.

The preview enumerates personal and shared album links
exposed in the web indexes, scrolls the lists, and opens
each album sequentially in a temporary tab to run the
existing inventory scanner.

Google Photos may load thumbnails during navigation.

Automatic preview and name resolution do not request original media,
call the download manager, or modify the synchronization root.

Expand an album to inspect remote entries and unmatched local photos.

A matching media receipt and local SHA-256 establish
presence. A missing or empty target directory establishes
absence.

### Existing folders and photo reconciliation

The comparison considers local files with supported photo extensions.
Sidecars, Windows metadata, temporary files, RAW files and videos remain
untouched and do not block unrelated photos. Exact target names are checked
case-insensitively. A modified file with a prior receipt stays under review.
Two resolved remote names targeting the same file also require review.

Expand an album to resolve original filenames for missing and ambiguous
photos. When a receipt target disappeared, the preview can recognize a
renamed file by checking same-size candidates against the recorded SHA-256.
This local check does not change receipts. Without a trusted digest, a
matching name or size is only a candidate. Unknown sizes keep all remaining
unmatched photos in consideration. Inaccurate remote size metadata can
hide a renamed copy.

Use **Verifica foto locali con SHA-256** to check candidates explicitly.
After confirmation, each eligible remote resource is downloaded into memory
under the existing 24 MiB limit. Only identical bytes establish a receipt
for the actual local filename. Verification never saves a photo, replaces a
file or starts synchronization. A differing same-name file stays blocked.
An unmatched photo with a free destination can be synchronized separately.
Equality applies to the downloaded representation. Re-encoded copies may
have different digests even when they look identical.

Filename hints from undocumented metadata are advisory.
A remote ID identifies items when a filename is unavailable.

Counts refer to album memberships.

Duplicate titles, inaccessible indexes and incomplete
album scans require review.

A stable web list alone cannot certify that Google exposed
every accessible album.

### Index discovery and diagnostics

Each personal or sharing index reports the requested route, redirects,
distinct IDs seen there and newly discovered IDs across all routes.
These are source counts, not ownership classifications. Repeated links
retain previously observed titles and counts. Conflicting counts for the
same ID block ordinary album synchronization for the current preview.
The parser recognizes Italian and English totals, including grouped digits.

The scanner prefers scrollable ancestors of album links. It samples every
750 ms and requires eight unchanged intervals at the bottom of a ready,
nonempty list without visible loading indicators. After 24 unchanged
intervals it reports an empty list, pending loading or stalled scrolling.
The hard limit is 1,000 observations per route. Background tab throttling
can increase elapsed time. Loading detection uses visible ARIA indicators
and cannot detect every pending request.

Expand an album to inspect initial and RPC page counts, terminal evidence,
repeated media IDs and continuation tokens, and rejected rows. Repetitions
can result from normal overlap. The preview passes each new continuation
to the temporary album tab once. Diagnostic summaries omit token values.
Invalid frames, RPC payloads, unassigned pages and processing errors refer
to the entire worker document. They cannot identify a specific missing page.

In Brave, reload the extension and the source tab. Open a new preview,
compare both index summaries with known albums, and inspect a large album.
Check that repeated links contribute only once to the global total.
For slow loading, verify that a visible busy indicator prevents a stable
result. These checks require no photo transfers.

The Stop button preserves completed comparisons.
Closing the report discards it.

## Original filename resolution

Open an album in the preview to resolve original filenames
of missing and ambiguous photos using metadata only.

Keep the original signed-in Google Photos tab open.
If it closes, select **Riapri Google Foto per questa anteprima** at the
top of the report. Wait for the new tab to load, verify the account,
then collapse and reopen the album or restart its queue.

The report joins batch metadata by media ID and tries
per-item details for omitted records.

Unresolved names retain their IDs and can be retried.

Filename resolution does not download original media.

## Incremental synchronization

The album action handles missing supported photos.

Expand the album and wait for original filenames.

The button count includes missing supported photos with
a resolved original name. JPEGs also need the album resource URL.
Other supported photos, including HEIC, resolve the original by ID at
transfer time. An eligible item can still lack an accessible original.

Only clicking the synchronization button starts transfers.

Keep the report open.

Each file is checked before transfer, verified after
writing and reflected in the counts.

### Queue outcomes

Each album runs one sequential queue for synchronization or SHA-256
verification. The latest run in that album shows processed and unprocessed
counts, successes, conflicts, exclusions, errors and affected filenames.
The report distinguishes newly saved files from verified existing ones.
Verification distinguishes exact matches, different same-name files and
other nonmatches. Items outside both queues are counted separately.
Finishing a queue does not certify the entire album.

An unavailable resource, a download failure, an invalid image format,
an oversized file or a name conflict does not stop subsequent items.
Non-JPEG transfers require a resolved original URL. Permission failures,
lost browser or native messaging, changed destinations, disk or receipt
errors, HTTP 401 or 429 and unexpected responses stop the queue.
The failed item counts as attempted. A permission failure before dispatch
leaves every item unprocessed. No automatic retries run.

Successful transfers keep their receipts. Reopen the preview after a
destination or inventory change. Otherwise use the album action again
to retry eligible items. The report lasts until the next run for that
album or until the preview closes.

### Synchronization workflow

```text
Resolve album destination
          |
          v
Resolve original filename
          |
          v
Check local file and receipt
          |
          +---- Verified existing file --> Skip
          |
          +---- Unknown or changed file --> Conflict
          |
          v
Fetch remote media
          |
          v
Calculate SHA-256
          |
          v
Validate file signature
          |
          v
Write temporary file
          |
          v
Verify stored SHA-256
          |
          v
Publish without replacement
          |
          v
Store synchronization receipt
```

### Conflict handling

A verified existing file is skipped.

Unknown or changed files are reported as conflicts.

Existing files are not automatically overwritten.

The host verifies the staged file before publishing it
without replacement.

### Media integrity

For non-JPEG album items, the extension first looks for
the original resource in the item metadata.

The Windows host checks the received file signature
before writing.

This prevents, for example, saving a JPEG response
with an HEIC extension.

The host also verifies SHA-256 digests before publishing
the downloaded file.

These checks establish transfer integrity and basic
container compatibility. They do not independently prove
that Google Photos returned the original uploaded media.

### Current limitations

- Maximum transfer size: 24 MiB per photo.
- Video synchronization is not implemented.
- RAW synchronization is not implemented.
- Original resource availability depends on Google Photos.
- Existing albums are not automatically migrated.
- Automatic synchronization is not implemented.
- Local file deletion is not implemented.

## Single-photo synchronization

Acquire the album inventory, open one JPEG and its Info
panel, then click Sincronizza.

The background script checks a local SHA-256 receipt
before fetching the photo.

A verified existing file is skipped.

Unknown or changed files are reported as conflicts.

The legacy Save As button remains JPEG-only.

## Full album scan

Open an album directly and reload it after installing
the extension.

Open the popup, optionally enter the known album count,
and start the scan.

The scanner scrolls the page and collects observed
network responses.

It continues when the popup closes; reopen it to check
progress.

Complete means the observed terminal page and expected
unique count agree.

### Album inventory checks

The preview evaluates the exported album snapshot again after scrolling.
Only a complete inventory enables ordinary album synchronization.

| State | Evidence |
| --- | --- |
| complete | Terminal page and matching unique count, with no rejected normalized rows |
| inconsistent | More IDs than expected or rejected rows in an observed album page |
| incomplete | Missing terminal page or fewer IDs than expected |
| unverified | Terminal page observed with no expected count |

An inconsistent result takes precedence over other states. Even an empty
album needs terminal evidence. A failed scan or changed album stops the
comparison. Other unfinished inventories allow only an explicitly confirmed
partial transfer of eligible photos. Each new partial queue needs confirmation.
Single-photo transfers are independent of this album check.

Matching counts cannot prove that every intermediate response was observed
or that the web index exposed all albums. The scanner sees response tokens,
without a reliable request-to-response chain.

For manual validation in Brave, reload the extension and Google Photos.
Open a new preview and compare a known album count with its displayed ratio.
For an unverified album with eligible photos, cancel the partial action and
check that no transfer starts. Confirm only in a dedicated test destination
and check that the report still labels the outcome as partial.

### Scan limits

A stalled scan stops after roughly 12 seconds without
progress; the overall limit is 300 iterations.

Stop scan cancels scrolling.

Inspect Network inventory for the collected media.

Reload the album if its initial network page was missed.

The scroll-container heuristic and browser integration
require live testing.

No files are downloaded or changed by this scanner.

## Testing

### Native host tests

```powershell
go test -v native/main.go native/main_test.go
```

The native tests cover:

- Photo container signature recognition.
- Invalid media container rejection.
- HEIC, HEIF and AVIF differentiation.
- Year-prefix detection.
- Invalid year-prefix rejection.

### JavaScript tests

Build the Native Messaging Host before running
integration tests.

```powershell
$env:GPS_TEST_EXE = "$PWD\GooglePhotosSync.exe"

$tests = Get-ChildItem tests -Filter "*.test.js" -File

node --test $tests.FullName
```

Optionally provide a real JPEG fixture:

```powershell
$env:GPS_TEST_JPEG = "C:\path\to\sample.jpg"
```

The integration tests use temporary Pictures and
application data directories.

The tests cover:

- Album inventory acquisition.
- Bootstrap and RPC response deduplication.
- Album title identification.
- Original filename resolution.
- Local filesystem inventory.
- Native Messaging communication.
- Incremental JPEG synchronization.
- HEIC signature validation.
- Duplicate download prevention.
- File conflict detection.
- Year-based album directory creation.
- Read-only directory probing.
- Incremental synchronization of year-based albums.

### Manual validation of year-based organization

Create or select the following Google Photos albums:

- 2026 Test
- 2025 Test
- The Office

Synchronize at least one supported photo from each album.

Verify the resulting directory structure:

```text
Pictures/
├── 2026/
│   └── 2026 Test/
├── 2025/
│   └── 2025 Test/
└── The Office/
```

Run the synchronization again and verify that already
synchronized files are not downloaded again.

Verify that opening the library preview does not create
directories for albums that have not been synchronized.

### Manual validation of original media

Reload the album grid, open a known JPEG, then use
Download selected photo.

The button resolves the viewer's media ID against
resource URLs seen in album or detail rows.

The photo URL suffix is experimental.

Open the photo's Info panel to display its JPEG filename
and dimensions.

The extension passes that filename to the browser's
Save As dialog.

Save the native Google Photos download and the extension
download in separate empty folders, keeping both
suggested names.

Compare filenames, byte lengths and SHA-256 digests
of the completed files.

Matching hashes establish equality to the native
download for that sample.

Repeat the comparison for supported non-JPEG formats
using the album synchronization workflow.

Videos and RAW media remain outside the scope of
the current implementation.

### Initial data and validation (0.2.2)

On a direct album reload the extension inspects inline
AF_initDataCallback scripts for literal JSON containing
the known album-page array and a matching album ID.

It never evaluates scripts.

Other encodings and layouts may be missed.

In the Firefox test on Foto Spagna 2025, ds:7 contained
300 distinct media IDs, disjoint from the 507 RPC IDs.

The full scan now checks the document again at startup
for callbacks missed during loading.

An unchanged callback is processed once per album and
script element.

Run the synthetic regression tests with:

```powershell
node --test tests/discovery.test.js
```

1. Build, reload the extension, open Foto Spagna 2025
   directly and hard reload. Before scrolling, open
   Diagnostics. Record bootstrap callbacks, unsupported
   literals, matched pages/rows and the inventory count.
   Rows include repeats.

2. Enter 807 and start the scan. Expect complete,
   807 unique IDs and a terminal page. Check Network
   inventory for the correct album and spot-check both
   early and late photos. RPC pagesReceived excludes
   bootstrap pages.

3. Repeat from a fresh reload at 80%, 100% and 125%
   zoom in Chromium and Firefox. Check the same ID set
   each time. Check album link discovery on the album
   list, photo discovery inside the album, stopping a
   scan, and clearing inventory. Reload after clearing
   to reacquire the initial document.

4. If incomplete, open DevTools Network before reload,
   preserve the log and inspect the initial Document
   response. Search for AF_initDataCallback and for the
   ID of an early album photo missing from Network
   inventory. Check whether that ID occurs inside a
   callback or an early snAcKc response. Report the
   browser, zoom, counters, callback key, array index
   path to the rows and row count. Redact identifiers
   and URLs. Avoid sharing full HTML, response bodies,
   or HAR files.

## Security and privacy

- The extension uses the authenticated Google Photos
  browser session.
- The native host restricts operations to the configured
  synchronization root.
- Album names and filenames are validated.
- Redirected album and year directories are rejected.
- Downloaded files are checked against SHA-256 digests.
- Supported media container signatures are validated.
- Existing files are not automatically overwritten.
- Local files are never automatically deleted.
- No automatic migration of existing albums is performed.

The implementation is experimental and should not be
treated as a substitute for an independent backup.

## Project structure

```text
GooglePhotos Sync/
├── extension/
│   ├── manifests/
│   │   ├── chromium.json
│   │   └── firefox.json
│   └── src/
│       ├── content/
│       ├── ui/
│       └── sync.js
├── native/
│   ├── main.go
│   └── main_test.go
├── scripts/
│   └── build.ps1
├── tests/
├── dist/
│   ├── chromium/
│   └── firefox/
├── GooglePhotosSync.exe
└── README.md
```

## Development roadmap

- [x] Cross-browser extension scaffolding
- [x] Google Photos content script
- [x] Visible album link discovery
- [x] Visible media link discovery
- [x] Bootstrap and RPC inventory acquisition
- [x] Original filename resolution
- [x] Native Messaging Host
- [x] Local filesystem scanning
- [x] Read-only library preview
- [x] Incremental JPEG synchronization
- [x] Multiformat photo synchronization
- [x] File integrity verification
- [x] Duplicate download prevention
- [x] Year-based album organization
- [ ] Complete album enumeration guarantee
- [ ] Original media validation across supported formats
- [ ] Comprehensive metadata preservation validation
- [ ] Video synchronization
- [ ] RAW synchronization
- [ ] Large file transfers
- [ ] Automatic album migration
- [ ] Interrupted transfer recovery
- [ ] Automated periodic synchronization

## Changelog

### 0.5.3

- Ignore common menu labels and check album totals against index counts.
- Follow observed album continuations in the temporary preview tab.
- Scope loading indicators to the list and avoid repeated shared routes.
- Identify JPEG substitutions for non-JPEG files, including PNG, with
  source and response hostnames and byte counts.

### 0.5.2

- Allow original downloads from the exact HTTPS origin `lh3.google.com`
  in both browser manifests, metadata resolution and the background worker.
- Keep original URLs intact and retain native file signature and SHA-256 checks.

### 0.5.1

- Resolve non-JPEG originals independently of thumbnail availability.
- Request personal item metadata without shared-album context and
  read the original URL from positional and sparse responses.
- Distinguish missing originals, blocked hosts and JPEG substitutions.
  The standard download link is never substituted for an original.
- Allow manual reconnection after the source tab closes.
- Pending validation with real HEIC resources in Brave.

### 0.5.0

- Check terminal evidence and unique counts before ordinary album sync.
- Report index coverage, duplicate observations and malformed responses.
- Reconcile existing photos using receipts or explicit SHA-256 verification.
- Continue after individual failures and summarize each album queue.
- Pending validation in Brave and Firefox.

### 0.4.4

- Added automatic year-based album organization.
- Added year-prefix detection for years 2000–2099.
- Preserved original album names inside year directories.
- Preserved flat directory organization for undated albums.
- Updated local inventory, probe and save destination resolution.
- Preserved read-only behavior during library preview.
- Added native year-detection tests.
- Added year-based synchronization integration tests.
- Updated Chromium and Firefox manifests.
- Updated project documentation.

### 0.4.3

- Extended synchronization beyond JPEG.
- Added HEIC, HEIF, PNG, GIF, WebP, AVIF and TIFF support.
- Added original resource lookup for non-JPEG media.
- Added native media container signature validation.
- Added multiformat synchronization tests.
- Retained the 24 MiB transfer limit.

### 0.4.2

- Incremental JPEG synchronization.
- Album-level missing-photo synchronization.
- Original filename resolution.
- SHA-256 synchronization receipts.
- Local file conflict detection.

### 0.2.2

- Initial document bootstrap acquisition.
- RPC and bootstrap inventory deduplication.
- Improved album inventory completeness checks.
- Regression tests for overlapping media responses.
