# Altar Studio brand

The mark is four slides, the operator's slide grid, whose gutters form a cross. The bottom-right slide is lit blue: the slide that's on screen.

![Lockups, marks and app icons at every size](preview.png)

## Files

| File | Use |
| --- | --- |
| `mark-on-dark.svg` / `mark-on-light.svg` | The mark alone |
| `mark-mono.svg` | One colour (`currentColor`): embossing, print, single-ink use |
| `lockup-horizontal-on-dark.svg` / `-on-light.svg` | Mark and wordmark side by side: headers, website, README |
| `lockup-stacked-on-dark.svg` / `-on-light.svg` | Mark above wordmark: splash screens, the sample logo breaker |
| `app-icon.svg` | Full-bleed app icon: Windows, Linux, store tiles |
| `app-icon-macos.svg` | macOS icon grid (824 px tile on a 1024 canvas) |
| `app-icon-16.svg`, `-24.svg`, `-32.svg` | Pixel-snapped icons so the cross stays sharp at small sizes |
| `build-icons.mjs` | Rebuilds `src-tauri/icons/` and `public/favicon.svg`: `npm run icons` |
| `logo-animation.swift` | Renders the 5-second logo animation (1920×1080, 60 fps MP4) from the stacked lockup to `src/assets/media/altar-studio-logo.mp4`: `npm run logo-video` (macOS) |

The wordmark is outlined, so the SVGs don't need fonts installed. In the app, `Logo` and `Wordmark` (`src/control/ControlApp.tsx`) draw the same artwork from `src/lib/brand.ts`. They take their colours from `--logo-ink` and `--logo-muted` in `src/styles/globals.css`, so they switch with the light and dark interface.

## Colours

| Name | Hex | Role |
| --- | --- | --- |
| Charcoal | `#191a22` | App icon tile, mark on light backgrounds |
| Paper | `#f5f7fa` | Mark and "altar" on dark backgrounds |
| Altar blue | `#4778ff` | The lit slide (always) |
| Slate | `#9aa1b2` / `#5c6170` | "studio" on dark / light backgrounds |

## Geometry

In a 100-unit box: 9-unit gutters, crossbar at 33% of the height, 8-unit radius on the four outer corners and 1.5 on the inner corners. On icons the mark fills 58% of the tile, and the tile radius is 22.5%. Icons at 16, 24 and 32 px use whole-pixel geometry with 2 px gutters.

## Wordmark

"altar studio" in lowercase Outfit: "altar" Medium (500), "studio" Regular (400) in slate, tracking −1%. Outfit is licensed under the SIL Open Font License 1.1. In running text the name is written "Altar Studio".

## Use

- Keep clear space around the mark of at least one gutter-and-column (about half the mark's width).
- Smallest sizes: 16 px for the mark alone, 96 px wide for the horizontal lockup.
- Keep the lit slide blue. When blue isn't available or the background is blue, use the mono mark.
- Don't rotate, outline, add effects to, or recolour the mark, and don't change its proportions.

## Logo animation

`src/assets/media/altar-studio-logo.mp4` is a 5-second sting: one slide appears and splits into the four, with light through the gutters as the cross opens; the bottom-right slide goes live in blue, the mark rises and the wordmark comes in under it. It ends on the empty background it starts on, so it loops cleanly. First-run sample content adds it to Media and uses it in the timed "Logo Animation (5 s)" breaker. Workspaces that got the sample library before it existed (before 0.2.7) get both once, on their next start (`src/lib/logoAnimation.ts`). The light is only behind the mark while it opens; from 3 s the lockup is shown exactly as the master.

## Changing the artwork

Edit the SVG masters (the geometry is plain rounded rectangles), then run `npm run icons`. If you change the mark's shape, update `MARK_PATHS` in `src/lib/brand.ts` and the inline lockups in the two splash screens (`splash.html`, and `#splash` in `index.html`) to match.
