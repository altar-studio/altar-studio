# Altar Studio Autopilot

A separate app that listens to the service and follows it, so Altar Studio's slides move with the
speaker. Altar Studio stays in charge of Live: it runs the Autopilot Link (a WebSocket server),
tells Autopilot what is live and what the live item says, and carries out Autopilot's commands only
when its own safety rules allow them.

Status: **Phase 0 (beta branch)**. The Link, the app's lifecycle and listening work; Autopilot shows
what is live and what it hears, feeds Altar Studio's Heard list, and has a test button that steps
Live forward. Following the speaker comes in Phase 1. Network mode (Autopilot on another computer)
is still to come.

## Layout

| Path | What |
| --- | --- |
| `autopilot/` | This app (Tauri 2 + React). It has no npm packages of its own: it uses Altar Studio's `node_modules` and, through the `@` alias, Altar Studio's interface styles and components. |
| `crates/autopilot-link/` | The Link's messages, shared by both apps. Bump `PROTOCOL` on any incompatible change. |
| `crates/altar-speech/` | Offline speech-to-text, shared with Altar Studio's Listen. |
| `src-tauri/src/autopilot.rs` | Altar Studio's side: Link server, launching and watching Autopilot. |
| `src-tauri/src/coordinator.rs` | `autopilot_step` and the safety rules, applied under the coordinator lock. |
| `src/state/autopilot.ts`, `src/control/present/AutopilotPill.tsx` | The control bar pill, switches per resource type, pause (A) and the off switch. |

## How the two apps meet (mode A, same computer)

1. The operator switches Autopilot on for The Word or Songs & hymns in Altar Studio's control bar.
2. Altar Studio stops its own Listen (one listener per service), opens the Link on `127.0.0.1`
   (a random port) and starts `altar-autopilot --altar-studio`.
3. It writes one JSON line to Autopilot's standard input: the Link address, a one-time key, its
   speech-model folder (shared, so models are not downloaded twice) and Listen's model and input.
   Standard input stays open; when it closes, Altar Studio has gone and Autopilot exits.
4. Autopilot connects, says hello with the key, and gets the Live state and the live item's text.
   Every command names the Live revision it was based on; anything else is refused.

Altar Studio looks for the app next to its own executable, in `/Applications` (macOS),
`%LOCALAPPDATA%` / `%ProgramFiles%` (Windows) or `/usr/bin` (Linux), or at `ALTAR_AUTOPILOT_PATH`.

## Development

Build Autopilot into Altar Studio's target folder, so a development Altar Studio finds it next to
its own executable:

```bash
cd autopilot
CARGO_TARGET_DIR=../src-tauri/target npx tauri build --debug --no-bundle
```

Then run Altar Studio as usual (`npm run tauri dev` in the folder above) and switch Autopilot on in
the control bar. To try it without clicking, a development build of Altar Studio switches it on by
itself a few seconds after launch with:

```bash
ALTAR_AUTOPILOT_DEV=word:auto,show npm run tauri dev
```

(`word` / `songs` with `auto`, `suggest` or `off`; `show` also brings Autopilot's window up.) Both
apps print `[autopilot]` and `[speech]` lines to that terminal.

If the installed Altar Studio is open, a development build with the same identifier hands over to it
and exits; add `-- --config '{"identifier":"com.milton-black.altar-studio.dev"}'` to run beside it
(that build uses its own data folder).

To work on Autopilot's window with hot reload, run `npm run tauri dev` in this folder instead; it is
then not launched by Altar Studio and only says so.
