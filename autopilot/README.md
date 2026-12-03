# Altar Studio Autopilot

A separate app that listens to the service and follows it, so Altar Studio's slides move with the
speaker. Altar Studio stays in charge of Live: it runs the Autopilot Link (a WebSocket server),
tells Autopilot what is live and what the live item says, and carries out Autopilot's commands only
when its own safety rules allow them.

Status: **Phase 2 (beta branch)**.

- **Phase 1, scriptures inside The Word:** while a Word item is live Autopilot opens announced
  scriptures (planned ones Live, others in Preview), steps verse by verse as they are read, holds
  the verse during commentary, and goes back to the Word slide it left when the reading ends, when
  The Word is heard again or on a cue. A passage left unfinished resumes at its next unread verse.
- **Phase 2, suggestions:** The Word's next slide and the next lyric slide of a song or hymn go to
  Preview for the operator to take (GO LIVE, or PageDown for the next slide), in Suggest and Auto
  mode alike; Autopilot moving them Live itself is Phase 4. The line being sung is highlighted
  under Altar Studio's Live monitor and in Autopilot's window. A decision log per service records
  every suggestion and what the operator did, and the Autopilot menu shows the score.

## How the follower decides (Phase 1)

`autopilot/src/follow/follower.ts`, pure and tested (`follower.test.ts`): Live, the live item's
text, the planned scriptures and every transcript go in; commands come out. It reuses Altar
Studio's spoken-reference parser (`src/lib/spokenRefs.ts`).

- **Opening:** a reference heard while The Word is live opens Live when it overlaps a scripture
  planned in the Word item (or one left unfinished), at the spoken verse when one is given; any
  other clear reference with verses goes to Preview. "John 3" alone (no verse) is ignored unless
  planned.
- **Following:** the last words heard are aligned, in order, with the passage from where the reader
  is; the next verse is shown when its first words are heard. Speech that matches nothing is
  commentary and leaves the verse on screen; a spoken verse number jumps to it.
- **Returning:** to Word slide n (the one the passage left) on a cue ("as I was saying", "my second
  point"), when the slide's own words are heard (words the passage shares do not count, since a slide
  may quote it), or when the last verse has been read and the speaker moves on; to slide n+1 only
  when that slide is clearly heard. After 45 s of commentary, slide n goes to Preview once.
- **Unfinished readings:** remembered at the next unread verse while that Word item stays live;
  resumed on "let's continue reading", the verse's number, or its first words read aloud.

**Phase 2 additions:**

- **The Word's next slide:** suggested when its point number is spoken ("secondly", "point number
  three"), when its heading's words are said in order (all of its uncommon ones, at least two, the
  number left out), or when a run of its text is heard.
- **Songs and hymns**, following the research on sung lyrics (Claude memory
  `sung-lyrics-recognition-research`): matched against the song's own lines rather than trusting
  the transcript; followed line by line in the arrangement, with jumps to the first line of any
  other slide (a repeated chorus, the bridge) on stronger evidence; the next slide is suggested as
  soon as the last line of the current one is being sung, so it is ready in time. Only words heard
  since Live moved count: the transcript's partials repeat the whole utterance, and the previous
  slide's words would otherwise read as a jump to a slide that repeats them.
- **Lyric spotting** (experimental, off at first; *Also spot lyric lines* under Listening, saved on
  this computer): sherpa-onnx's streaming keyword spotter (`crates/altar-speech/src/lyrics.rs`,
  an 18 MB model downloaded like the speech models) is given the live song's lines (the first
  four words of each, more where two lines start alike) and reports each line it hears sung; the
  follower takes it straight to that line (`Follower.heardLine`), beside the transcript. On test
  singing the two missed different lines: together they suggested 36 of 47 slide changes in time
  against 28 for either alone, with no wrong suggestions (`autopilot/docs/kws-findings.md` on
  branch `research/kws-lyrics`). Spotted lines show in Heard with a note icon, and their
  suggestions say "(spotted)".
- **Decision log** (`src-tauri/src/autopilot_log.rs`): one JSON line per event in
  `<Altar Studio app data>/autopilot/logs/<date>-<service>.jsonl`, never leaving the computer.
  Outcomes: taken (the operator sent the suggestion Live within a minute), other (went elsewhere
  first), expired, missed (the operator moved within a followed item with no suggestion).

Altar Studio enforces its own rules on every command (coordinator.rs): the Word context (the Word
item and slide a passage was opened from), Live only for planned or reopened passages, returns only
to slide n or n+1, and the Phase 0 rules. Its control window carries out opens and returns through
the normal Go Live path (src/state/autopilotBridge.ts), so the scripture split, effects and live
history behave as if the operator had done it.

## Layout

| Path | What |
| --- | --- |
| `autopilot/` | This app (Tauri 2 + React). It has no npm packages of its own: it uses Altar Studio's `node_modules` and, through the `@` alias, Altar Studio's interface styles and components. |
| `crates/autopilot-link/` | The Link's messages, shared by both apps. Bump `PROTOCOL` on any incompatible change. |
| `crates/altar-speech/` | Offline speech-to-text, shared with Altar Studio's Listen. |
| `crates/autopilot-link/src/secure.rs` | Network mode: pairing (SPAKE2 with the six-digit code) and the encrypted channel (Noise NNpsk0, ChaCha20-Poly1305). |
| `src-tauri/src/autopilot.rs` | Altar Studio's side: Link server, launching and watching Autopilot. |
| `src-tauri/src/autopilot_net.rs` | Network mode: listening on the network, the Bonjour announcement, pairing, paired computers. |
| `autopilot/src-tauri/src/net.rs` | Autopilot's network side: discovery, pairing, remembered Altar Studios. |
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

## Network mode (mode B, another computer)

For a sound-desk computer with the desk feed plugged in. Off by default: in Altar Studio, Settings →
Autopilot → "Another computer on this network".

1. Altar Studio listens on port 47820 (another port if it is taken) and announces itself with
   Bonjour / mDNS as `_altar-autopilot._tcp`. The announcement points at its own host name,
   `altar-studio-<id>.local`, never the computer's: announcing the computer's own name makes macOS
   see a conflict and rename the computer.
2. "Pair a computer" shows a six-digit code for three minutes. Autopilot, started on its own on the
   other computer, lists the Altar Studios it finds (or takes a typed address), and the operator
   enters the code. The two run SPAKE2 with it and keep a 256-bit pair key; a wrong code fails
   without revealing anything, and pairing closes after five wrong attempts.
3. Every connection after that runs a Noise handshake with the pair key and encrypts every message.
   Altar Studio does not launch Autopilot in this mode; Autopilot reconnects by itself whenever
   Altar Studio is back. Paired computers are listed in Settings and can be removed.

Pair keys live in each computer's app data, readable by that user only: Altar Studio's
`autopilot/paired.json`, Autopilot's `network/studios.json`. Both Info.plists declare the local
network use and the Bonjour service, which macOS 15 asks about.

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

(`word` / `songs` with `auto`, `suggest` or `off`; `show` also brings Autopilot's window up;
`network` switches to network mode first, and `pair` opens pairing and prints the code.) Both apps
print `[autopilot]` and `[speech]` lines to that terminal.

`ALTAR_AUTOPILOT_DEV=word:suggest,songs:suggest,demo2` is the Phase 2 variant: the sermon, then the
sample "Amazing Grace" at 27 s, with the operator taking each suggestion 2.5 s after it appears.

To try Phase 1 without speaking: `ALTAR_AUTOPILOT_DEV=word:auto,demo` has the control window put
the sample sermon Live (and, 27 s later, open 1 Corinthians 13:4-7 as the operator would), and
`ALTAR_AUTOPILOT_DEV_SAY=<file>` makes Autopilot hear the file's lines (`<seconds>|<text>`) after
it connects.

To try network mode on one computer, run Altar Studio with `ALTAR_AUTOPILOT_DEV=network,word:auto,pair`,
then start Autopilot on its own with the printed code (a development build pairs at launch):

```bash
ALTAR_AUTOPILOT_DEV_PAIR=<this computer's IP>:47820:<code> ../src-tauri/target/debug/altar-autopilot
```

If the installed Altar Studio is open, a development build with the same identifier hands over to it
and exits; add `-- --config '{"identifier":"com.milton-black.altar-studio.dev"}'` to run beside it
(that build uses its own data folder).

To work on Autopilot's window with hot reload, run `npm run tauri dev` in this folder instead; it is
then not launched by Altar Studio and only says so.

## Releases

Autopilot ships in every Altar Studio release from the `beta` branch on, from the same tagged
commit, with **its own version** (`0.1.0-beta.N` while in beta). Compatibility between the two apps
is decided by the Link's `PROTOCOL` number, not by versions, so Autopilot's version only changes
when Autopilot itself changes.

To bump Autopilot's version, change it in four places: `autopilot/package.json`,
`autopilot/src-tauri/Cargo.toml`, `autopilot/src-tauri/tauri.conf.json`, and the `altar-autopilot`
entry in `autopilot/src-tauri/Cargo.lock`.

Pushing a release tag runs `scripts/release-upload.mjs` (the pre-push hook), which now:

- builds Autopilot right after Altar Studio, in the same clean worktree and Rust target folder
  (macOS: both dmgs; Windows: the .exe, plus the .msi only for versions without a pre-release
  part; Linux: deb, rpm and AppImage);
- uploads its installers to the same `releases/<tag>/build/<platform>/` folder, named
  `Altar.Studio.Autopilot_<version>_…`;
- lists them in their own section of `release.txt`, and under `autopilot` in each platform's
  entry of `releases/latest.json` (Altar Studio's `files` stay Altar Studio's only, as the website
  expects).

`RELEASE_SKIP_AUTOPILOT=1` releases Altar Studio alone; tags from before Autopilot existed do so by
themselves. Outside the script, by hand:

- **Linux (Docker on the Mac):** `npm run release:linux -- v<version>` (scripts/linux/) builds
  both apps' .deb, .rpm and AppImage from the tag in an Ubuntu 22.04 container, puts them in
  `releases/v<version>/build/Linux/`, and smoke-tests each on clean Ubuntu 22.04, Ubuntu 24.04 and
  Fedora 41 containers. Docker Desktop must be running. Upload the packages with the other
  platforms' to the GitHub release.
- **GitHub release:** attach the `Altar.Studio.Autopilot_…` files next to Altar Studio's, under an
  "Autopilot (optional)" heading in the notes. Altar Studio's "Get Autopilot" button opens the
  GitHub releases page.
- **Windows:** Altar Studio finds Autopilot in `%LOCALAPPDATA%\Altar Studio Autopilot\` (the .exe
  installer's per-user folder). On Linux it looks in `/usr/bin` (deb, rpm); an AppImage needs
  `ALTAR_AUTOPILOT_PATH`.
