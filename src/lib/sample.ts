/* Sample content made from original or public-domain material (spec "Navigation and first run"). */
import { api } from "./api";
import { BRAND, MARK_LIT, MARK_PATHS } from "./brand";
import { BUNDLED_KJV_ID, installBundledKjv } from "./bundledBible";
import { itemFromResource, newGroup, noteItem, scriptureItem } from "./items";
import { buildSearchText, songSubtitle } from "./search";
import type { BreakerData, LowerThirdData, PresentationData, Resource, SongData, ThemeData } from "./types";
import { uid } from "./utils";
import logoAnimationUrl from "@/assets/media/altar-studio-logo.mp4";
import { probeAndThumb } from "@/control/resources/media";
import { background, defaultBreaker, defaultLowerThird, defaultTheme, textStyle } from "@/render/defaults";

function song(title: string, data: Omit<SongData, "tags" | "linesPerSlide"> & Partial<SongData>): Partial<Resource<SongData>> & { id: string; kind: "song"; title: string } {
  const d: SongData = { tags: [], linesPerSlide: 0, ...data };
  return { id: uid(), kind: "song", title, subtitle: songSubtitle(d), searchText: buildSearchText("song", title, d), data: d };
}

function sec(type: SongData["sections"][number]["type"], label: string, short: string, text: string) {
  return { id: uid(), type, label, short, text };
}

/** Render the stacked Altar Studio lockup to PNG so the sample logo breaker has real artwork. */
async function makeLogoPng(): Promise<Uint8Array> {
  const c = document.createElement("canvas");
  c.width = 1200;
  c.height = 600;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, c.width, c.height);

  // Stacked lockup proportions (branding/lockup-stacked-on-dark.svg): mark 2em, gap 0.56em, ascender 0.72em.
  const em = 110, mark = 2 * em, top = 64;
  g.save();
  g.translate((c.width - mark) / 2, top);
  g.scale(mark / 100, mark / 100);
  MARK_PATHS.forEach((d, i) => {
    g.fillStyle = i === MARK_LIT ? BRAND.blue : BRAND.paper;
    g.fill(new Path2D(d));
  });
  g.restore();

  const baseline = top + mark + 0.56 * em + 0.72 * em;
  const heavy = `500 ${em}px "Outfit Variable", sans-serif`, light = `400 ${em}px "Outfit Variable", sans-serif`;
  g.textAlign = "left";
  g.font = heavy;
  const wAltar = g.measureText("altar ").width;
  g.font = light;
  const wStudio = g.measureText("studio").width;
  let x = (c.width - wAltar - wStudio) / 2;
  g.font = heavy;
  g.fillStyle = BRAND.paper;
  g.fillText("altar ", x, baseline);
  x += wAltar;
  g.font = light;
  g.fillStyle = BRAND.mutedOnDark;
  g.fillText("studio", x, baseline);

  g.textAlign = "center";
  g.font = '400 34px "Inter Variable", sans-serif';
  g.fillStyle = "rgba(255,255,255,0.7)";
  g.fillText("Sample church logo — replace in Settings", 600, 560);
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

export async function installSampleContent(opts: { bible: boolean }) {
  if (opts.bible) await installBundledKjv();
  await document.fonts.ready;
  const logo = await api.assetImportBytes("altar-sample-logo.png", await makeLogoPng());
  // The 5-second logo animation (branding/logo-animation.swift) goes into Media and plays in a breaker.
  // Its thumbnail is taken once the lockup has settled, not from the opening frames.
  const animation = await api.assetImportBytes("altar-studio-logo.mp4", new Uint8Array(await (await fetch(logoAnimationUrl)).arrayBuffer()));
  await probeAndThumb(animation, { posterAt: 3.5 });

  const songs = [
    song("Amazing Grace", {
      contentType: "hymn",
      authors: ["John Newton"],
      copyright: "Public domain",
      hymnal: "Sample Hymnal",
      hymnNumber: "1",
      language: "en",
      sections: [
        sec("verse", "Verse 1", "V1", "Amazing grace! how sweet the sound\nThat saved a wretch like me!\nI once was lost, but now am found,\nWas blind, but now I see."),
        sec("verse", "Verse 2", "V2", "’Twas grace that taught my heart to fear,\nAnd grace my fears relieved;\nHow precious did that grace appear\nThe hour I first believed!"),
        sec("verse", "Verse 3", "V3", "Through many dangers, toils and snares,\nI have already come;\n’Tis grace hath brought me safe thus far,\nAnd grace will lead me home."),
        sec("verse", "Verse 4", "V4", "The Lord has promised good to me,\nHis word my hope secures;\nHe will my shield and portion be\nAs long as life endures."),
        sec("verse", "Verse 5", "V5", "When we’ve been there ten thousand years,\nBright shining as the sun,\nWe’ve no less days to sing God’s praise\nThan when we’d first begun."),
      ],
      arrangement: [],
      linesPerSlide: 2,
    }),
    song("Holy, Holy, Holy", {
      contentType: "hymn",
      authors: ["Reginald Heber"],
      copyright: "Public domain",
      hymnal: "Sample Hymnal",
      hymnNumber: "2",
      language: "en",
      sections: [
        sec("verse", "Verse 1", "V1", "Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee;\nHoly, holy, holy, merciful and mighty!\nGod in three Persons, blessed Trinity!"),
        sec("verse", "Verse 2", "V2", "Holy, holy, holy! All the saints adore Thee,\nCasting down their golden crowns around the glassy sea;\nCherubim and seraphim falling down before Thee,\nWho wert, and art, and evermore shalt be."),
        sec("verse", "Verse 3", "V3", "Holy, holy, holy! though the darkness hide Thee,\nThough the eye of sinful man Thy glory may not see;\nOnly Thou art holy; there is none beside Thee,\nPerfect in power, in love, and purity."),
        sec("verse", "Verse 4", "V4", "Holy, holy, holy! Lord God Almighty!\nAll Thy works shall praise Thy name, in earth, and sky, and sea;\nHoly, holy, holy; merciful and mighty!\nGod in three Persons, blessed Trinity!"),
      ],
      arrangement: [],
      linesPerSlide: 2,
    }),
  ];
  const v1 = sec("verse", "Verse 1", "V1", "We gather in Your presence, Lord,\nWith open hearts we come\nTo lift Your name above all names,\nOur Father and our home");
  const ch = sec("chorus", "Chorus", "C", "Holy, worthy, faithful One,\nWe worship You alone\nYour light will lead us through the night\nUntil we’re safely home");
  const v2 = sec("verse", "Verse 2", "V2", "Your mercy meets us every day,\nYour grace is always new\nSo here we lay our burdens down\nAnd find our rest in You");
  const br = sec("bridge", "Bridge", "B", "All glory, all honour,\nAll praise belongs to You\n---\nAll glory, all honour,\nAll praise belongs to You");
  songs.push(
    song("Here In Your Presence", {
      contentType: "song",
      authors: ["Altar Studio sample"],
      copyright: "Original sample content — free to use",
      language: "en",
      tags: ["sample", "worship"],
      sections: [v1, ch, v2, br],
      arrangement: [v1.id, ch.id, v2.id, ch.id, br.id, ch.id],
      linesPerSlide: 2,
    }),
  );

  const songTheme: ThemeData = defaultTheme("song");
  const scriptureTheme: ThemeData = defaultTheme("scripture");
  const presTheme: ThemeData = defaultTheme("presentation");
  const themes = [
    { id: uid(), kind: "theme" as const, title: "Midnight Blue", subtitle: "Songs", searchText: "midnight blue song", data: songTheme },
    { id: uid(), kind: "theme" as const, title: "Scripture Classic", subtitle: "Scripture", searchText: "scripture classic", data: scriptureTheme },
    { id: uid(), kind: "theme" as const, title: "Clean Teaching", subtitle: "Presentations", searchText: "clean teaching sermon", data: presTheme },
    {
      id: uid(),
      kind: "theme" as const,
      title: "Warm Sunrise",
      subtitle: "Songs",
      searchText: "warm sunrise song",
      data: {
        ...defaultTheme("song"),
        background: background({ type: "gradient", gradient: "linear-gradient(160deg, #3a1c27 0%, #7a3b2e 45%, #e09f3e 100%)" }),
        text: textStyle({ fontFamily: "Georgia", fontWeight: 600 }),
      } satisfies ThemeData,
    },
  ];

  const logoBreaker: BreakerData = defaultBreaker({ mode: "held", logoHash: logo.hash, logoScale: 55, isLogo: true });
  const transition: BreakerData = defaultBreaker({ mode: "timed", durationMs: 1500, logoHash: logo.hash, logoScale: 45 });
  const animated: BreakerData = defaultBreaker({ mode: "timed", durationMs: 5000, logoHash: animation.hash });
  const welcome: BreakerData = defaultBreaker({
    mode: "held",
    background: background({ type: "gradient", gradient: "linear-gradient(135deg, #0d1020, #213070)" }),
    title: "Welcome",
    subtitle: "We’re glad you’re here",
    logoScale: 30,
  });
  const breakers = [
    { id: uid(), kind: "breaker" as const, title: "Church Logo", subtitle: "Held", searchText: "logo", data: logoBreaker },
    { id: uid(), kind: "breaker" as const, title: "Logo Transition (1.5 s)", subtitle: "Timed", searchText: "logo transition timed", data: transition },
    { id: uid(), kind: "breaker" as const, title: "Welcome", subtitle: "Held", searchText: "welcome", data: welcome },
    { id: uid(), kind: "breaker" as const, title: "Logo Animation (5 s)", subtitle: "Timed", searchText: "logo animation video timed", data: animated },
  ];

  const lts: { id: string; kind: "lowerthird"; title: string; subtitle: string; searchText: string; data: LowerThirdData }[] = [
    { id: uid(), kind: "lowerthird", title: "Speaker Name & Role", subtitle: "Native", searchText: "speaker name role", data: defaultLowerThird("speaker") },
    { id: uid(), kind: "lowerthird", title: "Announcement Bar", subtitle: "Native", searchText: "announcement", data: defaultLowerThird("announcement") },
    { id: uid(), kind: "lowerthird", title: "Scripture Lower Third", subtitle: "Native", searchText: "scripture verse", data: defaultLowerThird("scripture") },
  ];

  const prayer: PresentationData = {
    subtype: "prayer",
    slides: [
      { id: uid(), kind: "title", heading: "Call to Worship" },
      { id: uid(), kind: "prayer", heading: "Prayer 1", body: "Father, this is the day You have made; we rejoice and are glad in it.", scripture: "Psalm 118:24" },
      { id: uid(), kind: "prayer", heading: "Prayer 2", body: "We bow down and worship You, the Lord our Maker.", scripture: "Psalm 95:6" },
    ],
    references: ["Psalm 118:24", "Psalm 95:6"],
  };
  const sermon: PresentationData = {
    subtype: "sermon",
    slides: [
      { id: uid(), kind: "title", heading: "Love Never Fails" },
      { id: uid(), kind: "point", heading: "1. Love is patient", body: "Love waits without resentment and gives others room to grow.", reference: "1 Corinthians 13:4" },
      { id: uid(), kind: "point", heading: "2. Love is kind", body: "Kindness turns patience into action.", reference: "1 Corinthians 13:4" },
      { id: uid(), kind: "point", heading: "3. Love endures", body: "Love bears, believes, hopes and endures all things.", reference: "1 Corinthians 13:7" },
    ],
  };
  const presentations = [
    { id: uid(), kind: "presentation" as const, title: "Call to Worship", subtitle: "Prayer", searchText: buildSearchText("presentation", "Call to Worship", prayer), data: prayer },
    { id: uid(), kind: "presentation" as const, title: "Love Never Fails", subtitle: "The Word", searchText: buildSearchText("presentation", "Love Never Fails", sermon), data: sermon },
  ];

  const saved = await api.librarySaveBatch([...songs, ...themes, ...breakers, ...lts, ...presentations]);
  const byTitle = (t: string) => saved.find((r) => r.title === t)!;

  // Workspace defaults + church profile.
  const settings = await api.settingsGet<Record<string, unknown>>("app");
  await api.settingsSet("app", {
    ...(settings ?? {}),
    defaultThemes: { song: themes[0].id, scripture: themes[1].id, presentation: themes[2].id },
    defaultTranslation: opts.bible ? BUNDLED_KJV_ID : undefined,
    church: { name: "Sample Church", logoHash: logo.hash, logoBreakerId: breakers[0].id, transitionBreakerId: breakers[1].id, transitionMs: 1500 },
  });

  // Sample service mirroring the spec's grouped schedule example.
  const items = [];
  items.push(itemFromResource(byTitle("Welcome"))!);
  const ctw = newGroup("CTW", [itemFromResource(byTitle("Call to Worship"))!]);
  if (opts.bible) {
    const pack = (await api.bibleList()).find((b) => b.id === BUNDLED_KJV_ID);
    if (pack) {
      const p1 = await api.biblePassage(BUNDLED_KJV_ID, "PSA", 100, 1, 5);
      ctw.children.push({
        ...scriptureItem({ translation: BUNDLED_KJV_ID, translationName: pack.name, book: "PSA", bookName: "Psalms", chapter: 100, start: 1, end: 5, verses: p1.map((v) => ({ verse: v.verse, text: v.text })), attribution: "KJV" }),
        title: "FIRST SCRIPTURAL READING — Psalm 100",
      });
      const p2 = await api.biblePassage(BUNDLED_KJV_ID, "JHN", 3, 16, 17);
      ctw.children.push({
        ...scriptureItem({ translation: BUNDLED_KJV_ID, translationName: pack.name, book: "JHN", bookName: "John", chapter: 3, start: 16, end: 17, verses: p2.map((v) => ({ verse: v.verse, text: v.text })), attribution: "KJV" }),
        title: "SECOND SCRIPTURAL READING — John 3:16-17",
      });
    }
  }
  ctw.transition = { enabled: true, breakerId: breakers[1].id, durationMs: 1500 };
  items.push(ctw);
  const worship = newGroup("WORSHIP", saved.filter((r) => r.kind === "song").map((r) => itemFromResource(r)!));
  items.push(worship);
  const msg = itemFromResource(byTitle("Love Never Fails"))!;
  msg.title = "MESSAGE — Love Never Fails";
  items.push(msg);
  items.push(noteItem("Announcements after the message. Remember the offering cue."));
  items.push(itemFromResource(byTitle("Church Logo"))!);
  const svc = await api.serviceSave({
    id: uid(),
    name: "Sunday Service (Sample)",
    serviceDate: new Date().toISOString().slice(0, 10),
    notes: "Sample service made from original and public-domain content.",
    data: { items },
  });
  return svc;
}
