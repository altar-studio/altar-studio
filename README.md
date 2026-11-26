# Altar Studio

**Altar Studio by Milton Black** — a free, open-source desktop application for preparing and presenting church services on Windows and macOS. Scripture, songs, hymns, prayers, sermon material, media, camera feeds, themes, lower thirds and service breakers live in one schedule. Preparation and local presentation work offline, with no account.

The operator workflow follows the familiar EasyWorship arrangement — schedule on the left, a central slide grid (Main View), Preview and Live monitors on the right and searchable resources below — with Altar Studio's own interface, file formats and assets.

## Quick start

```bash
npm install
npm run tauri dev      # desktop app (Rust + webview)
npm run dev            # UI only in a browser, backed by an in-memory mock
npm run tauri build    # installers
```

Requirements: Node 20+, Rust (stable), and the Tauri 2 platform prerequisites (WebView2 on Windows, Xcode tools on macOS).

On first run you choose a workspace folder (default: `Documents/Altar Studio`), optionally install sample content (public-domain hymns, an original song, prayers, a sermon outline, themes, breakers, lower thirds) and the complete King James Version Bible pack, then assign displays or skip to single-screen rehearsal.

## Operating a service

| Action | How |
| --- | --- |
| Stage content | Click a schedule item or group, a library resource, or type a scripture reference. Staging never changes Live. |
| Preview | **Enter** once (or the Preview button) |
| Go live | **Enter** twice within 400 ms (adjustable), **Ctrl/Cmd+Enter**, or **GO LIVE** |
| Step live slides | **PageDown / PageUp** — holds at the item boundary |
| Black / Clear Text / Return | **B** / **C** / **R** |
| Logo | **Ctrl+L** (held until Return or another live command) |
| Stop media | **Shift+Space** |
| Sections | **Tab / Shift+Tab** outside fields, **Ctrl+Tab** anywhere |
| Help | **F1** |

Scripture entry: `gen` + **Tab** → Genesis; `3: 4-5` stages verses 4 and 5. Tab/Space move between book, chapter, verse and end verse; incomplete or invalid references can never be previewed or sent live.

## Architecture

```
src/                     React + TypeScript + Tailwind v4 + shadcn/ui (radix)
  App.tsx                role router: control | audience | confidence | identify windows
  control/               operator workspace (schedule, Main View, Preview/Live, resources, editors, settings)
  output/                audience and confidence renderers (render + acknowledge only)
  render/                shared layout engine (text fitting, pagination) and scene renderer
  state/                 zustand stores: workspace caches, service + autosave/undo, presentation gesture
  lib/                   domain types, typed Rust bindings, Bible reference parser, song text format, doc parsing
src-tauri/src/
  coordinator.rs         Rust-owned Preview/Live state, command IDs, scene revisions, timed transitions
  outputs.rs             monitor enumeration, fullscreen output windows, identify, disconnect watch
  db.rs library.rs       SQLite (WAL, migrations, FTS5) for resources, services, settings, history
  assets.rs              immutable SHA-256 hash-addressed media store
  bible.rs               altar-bible/1 packs, passage validation, keyword search
  backup.rs              VACUUM INTO backups, daily/weekly retention, validated restore
  package.rs             .altar portable service packages (validated ZIP)
  docparse.rs pptx.rs    DOCX extraction, PowerPoint import
```

The control window sends pinned target snapshots (item, slides, slide index, content revision) with a command ID; Rust validates readiness, serialises the commit, bumps the scene revision and broadcasts a frame. Audience and confidence windows render that frame and acknowledge the revision with their window-session ID. Timed transitions carry unique IDs so a stale timer can never replace a newer scene; Black, Logo and newer live commands cancel them.

## File formats

**Bible pack (`altar-bible/1`)** — JSON:

```json
{ "format": "altar-bible/1", "id": "web", "name": "World English Bible", "abbreviation": "WEB",
  "language": "en", "version": "1.0",
  "rights": { "copyright": "…", "license": "…", "redistribution": "…", "attribution": "WEB" },
  "books": [ { "id": "GEN", "name": "Genesis", "chapters": [ ["In the beginning…", "…"] ] } ] }
```

Book IDs are USFM codes. Ship only packs whose redistribution permission is recorded.

**Song text (UTF-8 `.txt`)**

```
Title: Amazing Grace
Author: John Newton
Type: hymn
Number: 1
Order: V1 V2 V3

[Verse 1]
Amazing grace! how sweet the sound
---            (explicit slide break)
```

**Service package (`.altar`)** — ZIP with `manifest.json` (schema, checksums), `service.json`, `resources.json`, `assets.json` and `assets/<sha256>.<ext>`. Feeds are exported as label + type only (no credentials or device IDs); restricted Bible text stays as a translation ID and reference.

## Status of first-release capabilities

Implemented: libraries and editors for songs/hymns, scripture, prayers, The Word, slides, themes, breakers, lower thirds and feeds; schedule groups with snapshots; Preview/Live with the Enter gesture; external audience and confidence windows; timed logo transitions; image and looping-video backgrounds with playback continuity; local cameras with split camera/scripture layouts; DOCX/TXT/PDF import with review; PowerPoint import (static rendering); preflight; autosave, backups and restore; portable packages.

Prototype items that still need native components before release (see the specification's milestone 1):

- **Animated PowerPoint playback** — decks currently render as static slides rebuilt from text, pictures and backgrounds, with a fidelity report. The bundled presentation engine (LibreOffice Impress candidate) is not integrated.
- **RTSP network cameras and the phone companion** — configuration exists; playback needs the supervised native decoder and the WebRTC companion app.
- **Alpha MOV (ProRes 4444)** — depends on webview codec support until a native decode path is added.
- **OS keychain storage for camera credentials** — passwords are refused rather than stored.

## Licence

MIT is the proposed licence for original application code (owner's decision pending). Content packs, fonts, sample media and branding carry their own permissions.
