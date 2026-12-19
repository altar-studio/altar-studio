# Lyrics library sources

The songs the website offers for download, one folder per collection. Build them with

```
npm run packs:songs              # fails if any song is not proofread
npm run packs:songs -- --draft   # builds anyway, and the website says the songs are a preview
```

`scripts/build-song-library.ts` checks every song's rights record, then writes into
`../landing/public/downloads/songs/`:

- `<collection>/<song>.txt` and `<song>.docx`: each song in the Altar Studio song text format and
  as a Word document. Songs & Hymns → Import reads both, metadata included.
- `<collection>-<version>-txt.zip` and `-docx.zip`: the whole collection, with `LICENCE.txt`.
- `index.json`: the `altar-song-library/1` catalog the website's Songs page lists.

## What may go in

Only songs that are public domain everywhere we distribute, songs written by Altar Studio, and songs
whose writer or publisher gave written permission. Popular modern worship songs are copyrighted:
they go in only with that permission. Have a copyright lawyer review these rules before launch.

The build enforces the rules it can check, as of the day it runs:

| `Rights:` | Needs |
| --- | --- |
| `public-domain` | `Year:` first published at least 96 years ago (US); every author and translator in `Died:` died more than 70 years ago (EU, UK, Nigeria and most of Africa); a dated `Source:` edition; `Copyright: Public domain` |
| `permission` | `Copyright:` the notice the writer asked for; `Granted by:` and `Granted on:` (keep the signed form on file) |
| `original` | `Copyright:` our notice |

A hymn with a modern translation, an added verse or a hymnal's rewrite is not public domain: leave
those parts out or get permission. Anything unclear stays out.

## Song file

The song text format the app imports, plus library-only keys that the build removes from the
downloads:

```
Title: It Is Well with My Soul
Author: Horatio G. Spafford
Type: hymn
Copyright: Public domain
Tags: peace, trust, assurance
Order: V1 C V2 C V3 C V4 C
Language: en
Rights: public-domain
Year: 1876
Source: Gospel Hymns No. 2 (Bliss and Sankey, 1876)
Died: Horatio G. Spafford 1888
Tune: VILLE DU HAVRE
Meter: 11 8 11 9 with refrain
Checked by: (the second person who proofread the words against the source)
Checked on: 2027-01-20

[Verse 1]
When peace, like a river, attendeth my way,
…
```

- `Translator:` names a translator; the download lists them after the authors.
- `Died:` lists everyone who wrote words, `Name 1888; Name 1823`. Write `Anonymous` for an unknown
  writer, which needs no year.
- The file name is the song's id: keep it stable, so later versions update songs in place.
- `Checked by:` and `Checked on:` record the proofread against the source. A release build needs
  both on every song.

Each collection folder holds a `collection.json` with `id`, `name`, `language`, `languageName`,
`version` and `description`. Raise `version` when its songs change.
