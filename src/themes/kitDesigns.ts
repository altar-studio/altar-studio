/* The theme kit designs: two everyday kits and one kit per occasion. Pure data (see kits.ts).
 * Songs are public domain; readings name KJV passages that the build fills in from the bundled
 * Bible. Words in [brackets] are placeholders the church changes before the service. */
import type { KitBreakerSpec, KitSpec } from "./kits.ts";
import { lin } from "../lowerthirds/packs.ts";

const OUTFIT = "Outfit Variable";
const MONT = "Montserrat Variable";
const MERRI = "Merriweather Variable";
const PLAYFAIR = "Playfair Display Variable";
const CINZEL = "Cinzel Variable";
const CAVEAT = "Caveat Variable";

/** Welcome, please stand, giving and logo breakers, plus a pre-service holding slide. */
function core(welcome: string, welcomeSub: string, extra: KitBreakerSpec[] = []): KitBreakerSpec[] {
  return [
    { key: "starting-soon", role: "countdown", title: "Starting soon", subtitle: "Please take your seats" },
    { key: "welcome", role: "welcome", title: welcome, subtitle: welcomeSub },
    { key: "please-stand", role: "stand", title: "Please stand", subtitle: "as we worship together" },
    ...extra,
    { key: "offering", role: "offering", title: "Tithes and offerings", subtitle: "“God loveth a cheerful giver” · 2 Corinthians 9:7" },
    { key: "logo", role: "logo", title: "" },
  ];
}

/* ---------------- Everyday ---------------- */

const sundayClean: KitSpec = {
  id: "altar.kit.sunday-clean",
  slug: "sunday-clean",
  name: "Sunday Clean",
  version: "1.0.0",
  added: "2026-12-19",
  description: "White and navy, Montserrat and Merriweather: a calm, minimal look for every Sunday.",
  occasion: "everyday",
  tier: "free",
  tone: "light",
  palette: ["#ffffff", "#dde5f1", "#14213d", "#2f5da8"],
  fonts: { heading: MONT, body: MONT, scripture: MERRI },
  ink: { text: "#14213d", heading: "#14213d", accent: "#2f5da8", footer: "#2a4f8f" },
  backgrounds: {
    song: "linear-gradient(160deg, #ffffff 0%, #eef2f8 60%, #dde5f1 100%)",
    scripture: "linear-gradient(160deg, #fbfcfe 0%, #eef2f8 100%)",
    presentation: "linear-gradient(180deg, #ffffff 0%, #f1f4f9 100%)",
    announcement: "linear-gradient(135deg, #ffffff 0%, #e8eef7 100%)",
    breaker: "linear-gradient(150deg, #14213d 0%, #1d3461 60%, #2f5da8 100%)",
  },
  breakerInk: "#ffffff",
  photos: [{ key: "sky", brief: "Open blue sky with soft clouds or clean modern church architecture, calm centre", uses: ["breaker:welcome", "breaker:starting-soon"], dim: 0.5 }],
  breakers: core("Welcome", "We’re glad you’re here"),
  lowerThirds: {
    panel: lin(180, ["#ffffff", 0], ["#eef2f8", 100]),
    text: "#14213d",
    accent: "#2f5da8",
    tabText: "#ffffff",
    occasion: { title: "Series", headline: "[Sermon series]", subtext: "Week [2] · [Pastor’s name]" },
  },
  sample: {
    songs: [
      {
        title: "Holy, Holy, Holy",
        authors: ["Reginald Heber"],
        sections: [
          ["verse", "Verse 1", "Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee;\nHoly, holy, holy, merciful and mighty!\nGod in three Persons, blessed Trinity!"],
          ["verse", "Verse 4", "Holy, holy, holy! Lord God Almighty!\nAll Thy works shall praise Thy name, in earth, and sky, and sea;\nHoly, holy, holy; merciful and mighty!\nGod in three Persons, blessed Trinity!"],
        ],
      },
      {
        title: "Amazing Grace",
        authors: ["John Newton"],
        sections: [
          ["verse", "Verse 1", "Amazing grace! how sweet the sound\nThat saved a wretch like me!\nI once was lost, but now am found,\nWas blind, but now I see."],
          ["verse", "Verse 3", "Through many dangers, toils and snares,\nI have already come;\n’Tis grace hath brought me safe thus far,\nAnd grace will lead me home."],
        ],
      },
    ],
    readings: [{ book: "PSA", bookName: "Psalms", chapter: 100, start: 1, end: 5 }],
    prayer: { title: "Call to Worship", slides: [["Prayer", "Lord, this is the day You have made; we rejoice and are glad in it.", "Psalm 118:24"]] },
    sermon: {
      title: "Enter His Gates",
      points: [
        ["1. Come with joy", "Worship begins with gladness at who God is.", "Psalm 100:1-2"],
        ["2. Know whose you are", "We are His people and the sheep of His pasture.", "Psalm 100:3"],
        ["3. Give thanks", "Gratitude opens the gates of His presence.", "Psalm 100:4-5"],
      ],
    },
    announcements: [
      ["Midweek Bible study", "Wednesdays at 7 PM · [Room or hall]"],
      ["Volunteer with us", "Join the welcome, media or children’s teams · Speak to [name]"],
    ],
  },
};

const nightWorship: KitSpec = {
  id: "altar.kit.night-worship",
  slug: "night-worship",
  name: "Night Worship",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Dark with warm light and bold Outfit lyrics: high contrast for evening and youth worship.",
  occasion: "everyday",
  tier: "free",
  tone: "dark",
  palette: ["#07070a", "#1a0f0a", "#5a2a12", "#f4b860"],
  fonts: { heading: OUTFIT, body: OUTFIT, scripture: MERRI },
  ink: { text: "#ffffff", heading: "#ffffff", accent: "#f4b860", footer: "#f4d6a8" },
  backgrounds: {
    song: "radial-gradient(ellipse at 50% 115%, #5a2a12 0%, #1a0f0a 45%, #07070a 100%)",
    scripture: "radial-gradient(ellipse at 85% 100%, #3d1f10 0%, #120c09 50%, #07070a 100%)",
    presentation: "linear-gradient(170deg, #07070a 0%, #140d0a 60%, #2a160c 100%)",
    announcement: "linear-gradient(135deg, #0d0907 0%, #2a160c 100%)",
    breaker: "radial-gradient(ellipse at 50% 120%, #7a3a14 0%, #1f120b 50%, #07070a 100%)",
  },
  breakerInk: "#ffffff",
  photos: [
    { key: "bokeh", brief: "Warm amber bokeh or stage lights on a dark background, no people or logos", uses: ["song", "breaker:welcome"], dim: 0.55 },
    { key: "stage-light", brief: "Haze with a single warm light beam, dark lower half", uses: ["breaker:starting-soon"], dim: 0.5 },
  ],
  breakers: core("Welcome", "Come as you are"),
  lowerThirds: {
    panel: lin(180, ["rgba(20,13,10,0.92)", 0], ["rgba(7,7,10,0.92)", 100]),
    text: "#ffffff",
    accent: "#f4b860",
    tabText: "#1a0f0a",
    occasion: { title: "Now playing", headline: "[Song title]", subtext: "Led by [worship team]" },
  },
  sample: {
    songs: [
      {
        title: "Be Thou My Vision",
        authors: ["Irish traditional", "tr. Mary E. Byrne", "versified Eleanor H. Hull"],
        sections: [
          ["verse", "Verse 1", "Be Thou my Vision, O Lord of my heart;\nNaught be all else to me, save that Thou art—\nThou my best thought, by day or by night,\nWaking or sleeping, Thy presence my light."],
          ["verse", "Verse 2", "Be Thou my Wisdom, and Thou my true Word;\nI ever with Thee and Thou with me, Lord;\nThou my great Father, I Thy true son;\nThou in me dwelling, and I with Thee one."],
          ["verse", "Verse 3", "High King of heaven, my victory won,\nMay I reach heaven’s joys, O bright heaven’s Sun!\nHeart of my own heart, whatever befall,\nStill be my Vision, O Ruler of all."],
        ],
      },
      {
        title: "Holy, Holy, Holy",
        authors: ["Reginald Heber"],
        sections: [["verse", "Verse 3", "Holy, holy, holy! though the darkness hide Thee,\nThough the eye of sinful man Thy glory may not see;\nOnly Thou art holy; there is none beside Thee,\nPerfect in power, in love, and purity."]],
      },
    ],
    readings: [{ book: "JHN", bookName: "John", chapter: 1, start: 4, end: 5 }],
    prayer: { title: "Opening Prayer", slides: [["Prayer", "Lord, be our light in the darkness; draw near as we draw near to You.", "James 4:8"]] },
    sermon: {
      title: "Light in the Darkness",
      points: [
        ["1. The light has come", "In Him was life, and the life was the light of men.", "John 1:4"],
        ["2. The dark cannot overcome it", "No night is deeper than His light.", "John 1:5"],
        ["3. Walk in the light", "Those who follow Him will not walk in darkness.", "John 8:12"],
      ],
    },
    announcements: [
      ["Youth night", "Fridays at 6 PM · [Venue]"],
      ["Prayer room open", "After the service · All welcome"],
    ],
  },
};

/* ---------------- Occasions ---------------- */

const wedding: KitSpec = {
  id: "altar.kit.wedding-ivory",
  slug: "wedding-ivory",
  name: "Wedding · Ivory & Gold",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Ivory, champagne and deep gold with Playfair Display: for marriage services and vow renewals.",
  occasion: "wedding",
  tier: "free",
  tone: "light",
  palette: ["#fffaf0", "#ecd9b8", "#3b2a1a", "#7a4e10"],
  fonts: { heading: PLAYFAIR, body: PLAYFAIR, scripture: MERRI },
  ink: { text: "#3b2a1a", heading: "#3b2a1a", accent: "#7a4e10", footer: "#6e470f" },
  backgrounds: {
    song: "linear-gradient(160deg, #fffaf0 0%, #f6ead6 55%, #efdfc3 100%)",
    scripture: "linear-gradient(170deg, #fffdf7 0%, #f6ead6 100%)",
    presentation: "linear-gradient(180deg, #fffaf0 0%, #f3e6cf 100%)",
    announcement: "linear-gradient(135deg, #fffaf0 0%, #efdfc3 100%)",
    breaker: "radial-gradient(ellipse at 50% 40%, #5a3d1e 0%, #3b2a1a 55%, #22180e 100%)",
  },
  breakerInk: "#fdf3df",
  photos: [
    { key: "flowers", brief: "White roses or soft floral arrangement, warm light, calm space in the centre", uses: ["breaker:welcome", "breaker:starting-soon"], dim: 0.45 },
    { key: "rings", brief: "Wedding rings or candles on linen, shallow focus, no faces", uses: ["breaker:pronounced", "breaker:processional"], dim: 0.45 },
  ],
  breakers: core("The Wedding of", "[Bride] & [Groom]", [
    { key: "processional", role: "moment", title: "Please rise", subtitle: "for the bride" },
    { key: "pronounced", role: "moment", title: "Mr & Mrs [Surname]", subtitle: "What God has joined together" },
    { key: "reception", role: "moment", title: "Reception to follow", subtitle: "[Venue] · [Time]" },
  ]),
  lowerThirds: {
    panel: lin(180, ["#fffaf0", 0], ["#f3e6cf", 100]),
    text: "#3b2a1a",
    accent: "#7a4e10",
    tabText: "#fffaf0",
    occasion: { title: "Couple", headline: "[Bride] & [Groom]", subtext: "[Saturday 5 June 2027]" },
  },
  sample: {
    songs: [
      {
        title: "Love Divine, All Loves Excelling",
        authors: ["Charles Wesley"],
        sections: [
          ["verse", "Verse 1", "Love divine, all loves excelling,\nJoy of heaven, to earth come down;\nFix in us Thy humble dwelling;\nAll Thy faithful mercies crown!\nJesus, Thou art all compassion,\nPure, unbounded love Thou art;\nVisit us with Thy salvation;\nEnter every trembling heart."],
          ["verse", "Verse 4", "Finish, then, Thy new creation;\nPure and spotless let us be;\nLet us see Thy great salvation\nPerfectly restored in Thee;\nChanged from glory into glory,\nTill in heaven we take our place,\nTill we cast our crowns before Thee,\nLost in wonder, love, and praise."],
        ],
      },
      {
        title: "Holy, Holy, Holy",
        authors: ["Reginald Heber"],
        sections: [["verse", "Verse 1", "Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee;\nHoly, holy, holy, merciful and mighty!\nGod in three Persons, blessed Trinity!"]],
      },
    ],
    readings: [
      { book: "ECC", bookName: "Ecclesiastes", chapter: 4, start: 9, end: 12 },
      { book: "1CO", bookName: "1 Corinthians", chapter: 13, start: 4, end: 8 },
    ],
    prayer: { title: "Opening Prayer", slides: [["Prayer", "Gracious God, bless this day and this couple, and be the third strand in their marriage.", "Ecclesiastes 4:12"]] },
    sermon: {
      title: "A Threefold Cord",
      points: [
        ["1. Two are better than one", "Marriage is partnership: lifting each other up.", "Ecclesiastes 4:9-10"],
        ["2. Love that endures", "Love is patient and kind, and never fails.", "1 Corinthians 13:4-8"],
        ["3. Christ at the centre", "A cord of three strands is not quickly broken.", "Ecclesiastes 4:12"],
      ],
    },
    liturgy: {
      title: "Vows and rings",
      group: "THE MARRIAGE",
      slides: [
        ["The Vows", "[Groom] and [Bride] make their promises before God and these witnesses."],
        ["The Rings", "A sign of unending love and faithfulness."],
        ["The Declaration", "Those whom God has joined together, let no one put asunder."],
      ],
    },
    announcements: [
      ["Photographs", "Family photos straight after the service · [Location]"],
      ["Reception", "[Venue] · [Time] · All guests welcome"],
    ],
  },
};

const communion: KitSpec = {
  id: "altar.kit.communion",
  slug: "communion",
  name: "Holy Communion · Bread & Wine",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Deep burgundy and wheat gold with Cinzel titles: for the Lord’s Supper and communion Sundays.",
  occasion: "communion",
  tier: "free",
  tone: "dark",
  palette: ["#1c0a10", "#5e1a2c", "#e8c27a", "#fff5e8"],
  fonts: { heading: CINZEL, body: MERRI, scripture: MERRI },
  ink: { text: "#fff5e8", heading: "#fff5e8", accent: "#e8c27a", footer: "#e8c27a" },
  backgrounds: {
    song: "linear-gradient(160deg, #1c0a10 0%, #3d1220 55%, #5e1a2c 100%)",
    scripture: "linear-gradient(170deg, #150810 0%, #2e0f1a 60%, #451525 100%)",
    presentation: "linear-gradient(180deg, #1c0a10 0%, #33101c 100%)",
    announcement: "linear-gradient(135deg, #1c0a10 0%, #451525 100%)",
    breaker: "radial-gradient(ellipse at 50% 45%, #6b1f33 0%, #2e0f1a 55%, #12060b 100%)",
  },
  breakerInk: "#fff5e8",
  photos: [
    { key: "bread-cup", brief: "Bread and a cup of wine on dark wood, low warm light, no logos", uses: ["breaker:lords-supper", "breaker:remembrance"], dim: 0.5 },
    { key: "wheat", brief: "Wheat or grapes in warm low light, dark background", uses: ["song", "breaker:welcome"], dim: 0.55 },
  ],
  breakers: core("Welcome", "to the Lord’s table", [
    { key: "lords-supper", role: "moment", title: "The Lord’s Supper", subtitle: "Let us prepare our hearts" },
    { key: "remembrance", role: "moment", title: "Do this in remembrance of Me", subtitle: "Luke 22:19" },
    { key: "come-forward", role: "moment", title: "Please come forward", subtitle: "as the stewards direct you" },
  ]),
  lowerThirds: {
    panel: lin(180, ["rgba(46,15,26,0.94)", 0], ["rgba(28,10,16,0.94)", 100]),
    text: "#fff5e8",
    accent: "#e8c27a",
    tabText: "#1c0a10",
    occasion: { title: "Communion", headline: "The Lord’s Supper", subtext: "All who love the Lord are welcome at His table" },
  },
  sample: {
    songs: [
      {
        title: "When I Survey the Wondrous Cross",
        authors: ["Isaac Watts"],
        sections: [
          ["verse", "Verse 1", "When I survey the wondrous cross\nOn which the Prince of glory died,\nMy richest gain I count but loss,\nAnd pour contempt on all my pride."],
          ["verse", "Verse 2", "Forbid it, Lord, that I should boast,\nSave in the death of Christ my God!\nAll the vain things that charm me most,\nI sacrifice them to His blood."],
          ["verse", "Verse 3", "See from His head, His hands, His feet,\nSorrow and love flow mingled down!\nDid e’er such love and sorrow meet,\nOr thorns compose so rich a crown?"],
          ["verse", "Verse 4", "Were the whole realm of nature mine,\nThat were a present far too small;\nLove so amazing, so divine,\nDemands my soul, my life, my all."],
        ],
      },
      {
        title: "Amazing Grace",
        authors: ["John Newton"],
        sections: [["verse", "Verse 2", "’Twas grace that taught my heart to fear,\nAnd grace my fears relieved;\nHow precious did that grace appear\nThe hour I first believed!"]],
      },
    ],
    readings: [{ book: "1CO", bookName: "1 Corinthians", chapter: 11, start: 23, end: 26 }],
    prayer: { title: "Prayer of Preparation", slides: [["Prayer", "Search us, O God, and know our hearts; make us ready to receive.", "Psalm 139:23"]] },
    sermon: {
      title: "Do This in Remembrance",
      points: [
        ["1. His body, given", "The bread speaks of a life laid down for us.", "1 Corinthians 11:24"],
        ["2. His blood, the new covenant", "The cup tells of forgiveness bought at a price.", "1 Corinthians 11:25"],
        ["3. Until He comes", "Every table points to the coming feast.", "1 Corinthians 11:26"],
      ],
    },
    liturgy: {
      title: "Words of institution",
      group: "THE LORD’S SUPPER",
      slides: [
        ["The Bread", "This is my body, which is broken for you: this do in remembrance of me."],
        ["The Cup", "This cup is the new testament in my blood: this do ye, as oft as ye drink it, in remembrance of me."],
        ["Thanksgiving", "We give thanks for the body broken and the blood shed for us."],
      ],
    },
    announcements: [
      ["Communion stewards", "Please meet at the front after the final hymn"],
      ["Home communion", "For those unable to attend · Speak to [name]"],
    ],
  },
};

const baptism: KitSpec = {
  id: "altar.kit.baptism",
  slug: "baptism",
  name: "Baptism · Living Water",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Deep ocean blues and clear aqua: for baptism services and testimonies.",
  occasion: "baptism",
  tier: "free",
  tone: "dark",
  palette: ["#06283d", "#0b4f6c", "#1d7f8c", "#9ff0e6"],
  fonts: { heading: OUTFIT, body: OUTFIT, scripture: MERRI },
  ink: { text: "#ffffff", heading: "#ffffff", accent: "#9ff0e6", footer: "#c9f7f1" },
  backgrounds: {
    song: "linear-gradient(170deg, #041c2c 0%, #06283d 45%, #0b4f6c 100%)",
    scripture: "linear-gradient(180deg, #041c2c 0%, #083a52 100%)",
    presentation: "linear-gradient(160deg, #041c2c 0%, #06324a 100%)",
    announcement: "linear-gradient(135deg, #041c2c 0%, #0b4f6c 100%)",
    breaker: "radial-gradient(ellipse at 50% 110%, #136b7a 0%, #06283d 55%, #031522 100%)",
  },
  breakerInk: "#ffffff",
  photos: [
    { key: "water", brief: "Clear water surface or river with light rays, darker top area", uses: ["song", "breaker:welcome", "breaker:new-life"], dim: 0.5 },
    { key: "river", brief: "Calm river or lake at dawn, no people", uses: ["breaker:starting-soon"], dim: 0.55 },
  ],
  breakers: core("Baptism Sunday", "Celebrating new life in Christ", [
    { key: "new-life", role: "moment", title: "Buried with Him, raised to new life", subtitle: "Romans 6:4" },
    { key: "candidates", role: "moment", title: "Please welcome our candidates", subtitle: "[Names]" },
  ]),
  lowerThirds: {
    panel: lin(180, ["rgba(6,40,61,0.94)", 0], ["rgba(4,28,44,0.94)", 100]),
    text: "#ffffff",
    accent: "#9ff0e6",
    tabText: "#06283d",
    occasion: { title: "Candidate", headline: "[Candidate’s name]", subtext: "Baptised [today’s date]" },
  },
  sample: {
    songs: [
      {
        title: "Shall We Gather at the River",
        authors: ["Robert Lowry"],
        sections: [
          ["verse", "Verse 1", "Shall we gather at the river,\nWhere bright angel feet have trod,\nWith its crystal tide forever\nFlowing by the throne of God?"],
          ["chorus", "Chorus", "Yes, we’ll gather at the river,\nThe beautiful, the beautiful river;\nGather with the saints at the river\nThat flows by the throne of God."],
        ],
      },
      {
        title: "Amazing Grace",
        authors: ["John Newton"],
        sections: [["verse", "Verse 1", "Amazing grace! how sweet the sound\nThat saved a wretch like me!\nI once was lost, but now am found,\nWas blind, but now I see."]],
      },
    ],
    readings: [
      { book: "MAT", bookName: "Matthew", chapter: 28, start: 18, end: 20 },
      { book: "ROM", bookName: "Romans", chapter: 6, start: 3, end: 4 },
    ],
    prayer: { title: "Opening Prayer", slides: [["Prayer", "Father, we thank You for new life. Fill these candidates with Your Spirit.", "Acts 2:38"]] },
    sermon: {
      title: "Raised to Walk in Newness of Life",
      points: [
        ["1. Buried with Christ", "Baptism tells the story of the old life laid down.", "Romans 6:3-4"],
        ["2. Raised with Christ", "We rise to walk in newness of life.", "Romans 6:4"],
        ["3. Sent with Christ", "Go and make disciples of all nations.", "Matthew 28:19"],
      ],
    },
    liturgy: {
      title: "The baptism",
      group: "THE BAPTISM",
      slides: [
        ["Testimony", "Our candidates share what Jesus has done in their lives."],
        ["The Questions", "Do you turn to Christ? Do you trust in Him as Saviour and Lord?"],
        ["Baptism", "In the name of the Father, and of the Son, and of the Holy Spirit."],
      ],
    },
    announcements: [
      ["Next baptism class", "[Date] · Speak to [name] to join"],
      ["Celebrate with the candidates", "Refreshments in the hall after the service"],
    ],
  },
};

const dedication: KitSpec = {
  id: "altar.kit.dedication",
  slug: "child-dedication",
  name: "Child Dedication · Little Blessings",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Soft cream, lilac and sky with friendly Caveat headings: for child dedications and naming services.",
  occasion: "dedication",
  tier: "free",
  tone: "light",
  palette: ["#fdf6ee", "#f3ecf8", "#e6f1f7", "#5b3f8f"],
  fonts: { heading: CAVEAT, body: OUTFIT, scripture: MERRI },
  ink: { text: "#2d2a4a", heading: "#4a2f7a", accent: "#5b3f8f", footer: "#5b3f8f" },
  backgrounds: {
    song: "linear-gradient(160deg, #fdf6ee 0%, #f3ecf8 55%, #e6f1f7 100%)",
    scripture: "linear-gradient(170deg, #fffbf6 0%, #f1eef8 100%)",
    presentation: "linear-gradient(180deg, #fdf6ee 0%, #eef3f9 100%)",
    announcement: "linear-gradient(135deg, #fdf6ee 0%, #f0e9f7 100%)",
    breaker: "linear-gradient(150deg, #3b2a63 0%, #5b3f8f 55%, #46679a 100%)",
  },
  breakerInk: "#ffffff",
  photos: [{ key: "soft-light", brief: "Soft pastel flowers or a baby blanket texture in gentle light, no faces", uses: ["breaker:welcome", "breaker:little-children"], dim: 0.55 }],
  breakers: core("Welcome", "to our dedication service", [
    { key: "little-children", role: "moment", title: "Let the little children come to Me", subtitle: "Mark 10:14" },
    { key: "families", role: "moment", title: "Please welcome our families", subtitle: "[Family names]" },
  ]),
  lowerThirds: {
    panel: lin(180, ["#ffffff", 0], ["#f3ecf8", 100]),
    text: "#2d2a4a",
    accent: "#5b3f8f",
    tabText: "#ffffff",
    occasion: { title: "Child", headline: "[Child’s name]", subtext: "Son / daughter of [parents’ names]" },
  },
  sample: {
    songs: [
      {
        title: "Jesus Loves Me",
        authors: ["Anna B. Warner", "William B. Bradbury"],
        sections: [
          ["verse", "Verse 1", "Jesus loves me! This I know,\nFor the Bible tells me so;\nLittle ones to Him belong;\nThey are weak, but He is strong."],
          ["chorus", "Chorus", "Yes, Jesus loves me!\nYes, Jesus loves me!\nYes, Jesus loves me!\nThe Bible tells me so."],
          ["verse", "Verse 2", "Jesus loves me! He who died\nHeaven’s gate to open wide;\nHe will wash away my sin,\nLet His little child come in."],
        ],
      },
      {
        title: "Amazing Grace",
        authors: ["John Newton"],
        sections: [["verse", "Verse 4", "The Lord has promised good to me,\nHis word my hope secures;\nHe will my shield and portion be\nAs long as life endures."]],
      },
    ],
    readings: [
      { book: "1SA", bookName: "1 Samuel", chapter: 1, start: 27, end: 28 },
      { book: "MRK", bookName: "Mark", chapter: 10, start: 13, end: 16 },
    ],
    prayer: { title: "Opening Prayer", slides: [["Prayer", "Lord, thank You for the gift of children. We bring them to You today.", "Psalm 127:3"]] },
    sermon: {
      title: "For This Child I Prayed",
      points: [
        ["1. A gift received", "Every child is a gift from the Lord.", "1 Samuel 1:27"],
        ["2. A life given back", "We lend them to the Lord for all their days.", "1 Samuel 1:28"],
        ["3. A church that blesses", "Jesus took them in His arms and blessed them.", "Mark 10:16"],
      ],
    },
    liturgy: {
      title: "The dedication",
      group: "THE DEDICATION",
      slides: [
        ["The Parents’ Promise", "Will you raise this child to know and love the Lord?"],
        ["The Church’s Promise", "Will you, the church family, support and pray for this family?"],
        ["The Blessing", "The LORD bless thee, and keep thee: the LORD make his face shine upon thee."],
      ],
    },
    announcements: [
      ["Celebrate with the families", "Cake and refreshments after the service"],
      ["Children’s church", "Every Sunday · Ages 3–11 · [Room]"],
    ],
  },
};

const funeral: KitSpec = {
  id: "altar.kit.celebration-of-life",
  slug: "celebration-of-life",
  name: "Celebration of Life",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Quiet slate and soft lavender with Playfair Display: for funerals, memorials and thanksgiving services.",
  occasion: "funeral",
  tier: "free",
  tone: "dark",
  palette: ["#1b2230", "#3a4458", "#c9b8e0", "#f4f1ec"],
  fonts: { heading: PLAYFAIR, body: PLAYFAIR, scripture: MERRI },
  ink: { text: "#f4f1ec", heading: "#f4f1ec", accent: "#d6c8ea", footer: "#d6c8ea" },
  backgrounds: {
    song: "linear-gradient(170deg, #141a26 0%, #1b2230 45%, #2e3749 100%)",
    scripture: "linear-gradient(180deg, #141a26 0%, #262f40 100%)",
    presentation: "linear-gradient(160deg, #141a26 0%, #222a3a 100%)",
    announcement: "linear-gradient(135deg, #141a26 0%, #2e3749 100%)",
    breaker: "radial-gradient(ellipse at 50% 40%, #3a4458 0%, #1b2230 60%, #0f141d 100%)",
  },
  breakerInk: "#f4f1ec",
  photos: [
    { key: "dawn-sky", brief: "Soft dawn or dusk sky, muted lavender and grey, calm centre", uses: ["song", "breaker:in-memory"], dim: 0.5 },
    { key: "white-flowers", brief: "White lilies or flowers in soft light, dark background", uses: ["breaker:welcome", "breaker:starting-soon"], dim: 0.5 },
  ],
  breakers: [
    { key: "starting-soon", role: "countdown", title: "The service will begin shortly", subtitle: "Please take your seats" },
    { key: "welcome", role: "welcome", title: "A Celebration of Life", subtitle: "[Full name] · [Year] – [Year]" },
    { key: "please-stand", role: "stand", title: "Please stand", subtitle: "" },
    { key: "in-memory", role: "moment", title: "In loving memory", subtitle: "[Full name]" },
    { key: "reflection", role: "moment", title: "A moment of reflection", subtitle: "" },
    { key: "offering", role: "offering", title: "In lieu of flowers", subtitle: "Gifts to [charity] are gratefully received" },
    { key: "logo", role: "logo", title: "" },
  ],
  lowerThirds: {
    panel: lin(180, ["rgba(27,34,48,0.94)", 0], ["rgba(20,26,38,0.94)", 100]),
    text: "#f4f1ec",
    accent: "#d6c8ea",
    tabText: "#1b2230",
    occasion: { title: "In memory", headline: "[Full name]", subtext: "[Year] – [Year]" },
  },
  sample: {
    songs: [
      {
        title: "It Is Well with My Soul",
        authors: ["Horatio G. Spafford"],
        sections: [
          ["verse", "Verse 1", "When peace like a river attendeth my way,\nWhen sorrows like sea billows roll;\nWhatever my lot, Thou hast taught me to say,\nIt is well, it is well with my soul."],
          ["refrain", "Refrain", "It is well with my soul,\nIt is well, it is well with my soul."],
          ["verse", "Verse 4", "And, Lord, haste the day when my faith shall be sight,\nThe clouds be rolled back as a scroll;\nThe trump shall resound, and the Lord shall descend,\nEven so, it is well with my soul."],
        ],
      },
      {
        title: "Abide with Me",
        authors: ["Henry F. Lyte"],
        sections: [
          ["verse", "Verse 1", "Abide with me; fast falls the eventide;\nThe darkness deepens; Lord, with me abide.\nWhen other helpers fail and comforts flee,\nHelp of the helpless, O abide with me."],
          ["verse", "Verse 5", "Hold Thou Thy cross before my closing eyes;\nShine through the gloom and point me to the skies.\nHeaven’s morning breaks, and earth’s vain shadows flee;\nIn life, in death, O Lord, abide with me."],
        ],
      },
    ],
    readings: [
      { book: "PSA", bookName: "Psalms", chapter: 23, start: 1, end: 6 },
      { book: "JHN", bookName: "John", chapter: 14, start: 1, end: 3 },
    ],
    prayer: { title: "Prayer of Comfort", slides: [["Prayer", "God of all comfort, be near to all who mourn today, and hold us in Your peace.", "2 Corinthians 1:3-4"]] },
    sermon: {
      title: "In My Father’s House",
      points: [
        ["1. Let not your heart be troubled", "Jesus speaks peace into our grief.", "John 14:1"],
        ["2. A place prepared", "There is room in the Father’s house.", "John 14:2"],
        ["3. He will come again", "Our hope is to be where He is.", "John 14:3"],
      ],
    },
    liturgy: {
      title: "Tributes",
      group: "TRIBUTES",
      slides: [
        ["Life Story", "Remembering [name]: [short life story or dates]"],
        ["Tributes", "From family and friends"],
        ["Commendation", "We entrust [name] to the mercy and love of God."],
      ],
    },
    announcements: [
      ["Committal", "At [cemetery or crematorium] · [Time]"],
      ["Refreshments", "The family invites you to [venue] after the service"],
    ],
  },
};

const ordination: KitSpec = {
  id: "altar.kit.ordination",
  slug: "ordination",
  name: "Ordination · Called & Sent",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Royal purple and gold with Cinzel capitals: for ordinations, inductions and commissioning services.",
  occasion: "ordination",
  tier: "free",
  tone: "dark",
  palette: ["#160f2e", "#2c1a5c", "#45298a", "#e9c46a"],
  fonts: { heading: CINZEL, body: MONT, scripture: MERRI },
  ink: { text: "#ffffff", heading: "#ffffff", accent: "#e9c46a", footer: "#e9c46a" },
  backgrounds: {
    song: "linear-gradient(150deg, #160f2e 0%, #2c1a5c 55%, #3d2478 100%)",
    scripture: "linear-gradient(170deg, #120c26 0%, #261850 100%)",
    presentation: "linear-gradient(180deg, #160f2e 0%, #24164c 100%)",
    announcement: "linear-gradient(135deg, #160f2e 0%, #3d2478 100%)",
    breaker: "radial-gradient(ellipse at 50% 40%, #4a2c94 0%, #24164c 55%, #0e0a1e 100%)",
  },
  breakerInk: "#ffffff",
  photos: [{ key: "cathedral-light", brief: "Light through stained glass or cathedral columns, no people, darker edges", uses: ["song", "breaker:welcome", "breaker:charge"], dim: 0.55 }],
  breakers: core("Service of Ordination", "[Name of candidate]", [
    { key: "charge", role: "moment", title: "The charge", subtitle: "Please stand" },
    { key: "laying-on", role: "moment", title: "The laying on of hands", subtitle: "Let us pray" },
    { key: "here-am-i", role: "moment", title: "Here am I; send me", subtitle: "Isaiah 6:8" },
  ]),
  lowerThirds: {
    panel: lin(180, ["rgba(36,22,76,0.94)", 0], ["rgba(22,15,46,0.94)", 100]),
    text: "#ffffff",
    accent: "#e9c46a",
    tabText: "#160f2e",
    occasion: { title: "Ordinand", headline: "Rev. [Full name]", subtext: "Ordained [date] · [Church or district]" },
  },
  sample: {
    songs: [
      {
        title: "Take My Life and Let It Be",
        authors: ["Frances R. Havergal"],
        sections: [
          ["verse", "Verse 1", "Take my life, and let it be\nConsecrated, Lord, to Thee;\nTake my moments and my days,\nLet them flow in ceaseless praise."],
          ["verse", "Verse 2", "Take my hands, and let them move\nAt the impulse of Thy love;\nTake my feet, and let them be\nSwift and beautiful for Thee."],
          ["verse", "Verse 3", "Take my voice, and let me sing\nAlways, only, for my King;\nTake my lips, and let them be\nFilled with messages from Thee."],
        ],
      },
      {
        title: "Holy, Holy, Holy",
        authors: ["Reginald Heber"],
        sections: [["verse", "Verse 2", "Holy, holy, holy! All the saints adore Thee,\nCasting down their golden crowns around the glassy sea;\nCherubim and seraphim falling down before Thee,\nWho wert, and art, and evermore shalt be."]],
      },
    ],
    readings: [
      { book: "ISA", bookName: "Isaiah", chapter: 6, start: 1, end: 8 },
      { book: "2TI", bookName: "2 Timothy", chapter: 4, start: 1, end: 5 },
    ],
    prayer: { title: "Opening Prayer", slides: [["Prayer", "Lord of the harvest, we thank You for calling workers into Your field.", "Matthew 9:38"]] },
    sermon: {
      title: "Here Am I, Send Me",
      points: [
        ["1. A vision of God", "Every calling begins with seeing the Lord high and lifted up.", "Isaiah 6:1-4"],
        ["2. A touch of grace", "The one who is sent is first the one who is forgiven.", "Isaiah 6:5-7"],
        ["3. A willing answer", "Preach the word; be instant in season, out of season.", "2 Timothy 4:2"],
      ],
    },
    liturgy: {
      title: "The ordination",
      group: "THE ORDINATION",
      slides: [
        ["The Presentation", "[Name] is presented for ordination to the ministry of Word and Sacrament."],
        ["The Questions", "Do you believe yourself called by God to this ministry?"],
        ["The Charge", "Preach the word; be instant in season, out of season."],
      ],
    },
    announcements: [
      ["Reception", "Join us in [venue] to congratulate Rev. [name]"],
      ["Prayer partners", "Sign up to pray for our new minister · [Location]"],
    ],
  },
};

const harvest: KitSpec = {
  id: "altar.kit.harvest",
  slug: "harvest-thanksgiving",
  name: "Harvest Thanksgiving",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Warm amber, wheat and deep brown with Playfair Display: for harvest, thanksgiving and anniversary services.",
  occasion: "harvest",
  tier: "free",
  tone: "dark",
  palette: ["#2a1405", "#5c2d0c", "#8a4a12", "#f2c46d"],
  fonts: { heading: PLAYFAIR, body: OUTFIT, scripture: MERRI },
  ink: { text: "#fff8ec", heading: "#fff8ec", accent: "#f2c46d", footer: "#f2c46d" },
  backgrounds: {
    song: "linear-gradient(160deg, #1f0f04 0%, #3d1e08 50%, #5c2d0c 100%)",
    scripture: "linear-gradient(170deg, #1f0f04 0%, #3a1c07 100%)",
    presentation: "linear-gradient(180deg, #1f0f04 0%, #341a07 100%)",
    announcement: "linear-gradient(135deg, #1f0f04 0%, #4a250a 100%)",
    breaker: "radial-gradient(ellipse at 50% 110%, #8a4a12 0%, #3d1e08 55%, #170b03 100%)",
  },
  breakerInk: "#fff8ec",
  photos: [
    { key: "wheat-field", brief: "Golden wheat field at sunset, sky in the upper half for text", uses: ["song", "breaker:welcome", "breaker:starting-soon"], dim: 0.5 },
    { key: "harvest-table", brief: "Fruit, bread and produce on a rustic table, dark background, no brands", uses: ["breaker:bring-offering"], dim: 0.55 },
  ],
  breakers: core("Harvest Thanksgiving", "O give thanks unto the LORD; for he is good", [
    { key: "bring-offering", role: "moment", title: "Bring your harvest offering", subtitle: "Please come forward" },
    { key: "give-thanks", role: "moment", title: "Give thanks with a grateful heart", subtitle: "Psalm 100:4" },
  ]),
  lowerThirds: {
    panel: lin(180, ["rgba(61,30,8,0.94)", 0], ["rgba(31,15,4,0.94)", 100]),
    text: "#fff8ec",
    accent: "#f2c46d",
    tabText: "#2a1405",
    occasion: { title: "Thanksgiving", headline: "Harvest Thanksgiving", subtext: "[Year] · [Church name]" },
  },
  sample: {
    songs: [
      {
        title: "Come, Ye Thankful People, Come",
        authors: ["Henry Alford"],
        sections: [
          ["verse", "Verse 1", "Come, ye thankful people, come,\nRaise the song of harvest home;\nAll is safely gathered in,\nEre the winter storms begin.\nGod our Maker doth provide\nFor our wants to be supplied;\nCome to God’s own temple, come,\nRaise the song of harvest home."],
          ["verse", "Verse 2", "All the world is God’s own field,\nFruit unto His praise to yield;\nWheat and tares together sown,\nUnto joy or sorrow grown.\nFirst the blade, and then the ear,\nThen the full corn shall appear;\nLord of harvest, grant that we\nWholesome grain and pure may be."],
        ],
      },
      {
        title: "Amazing Grace",
        authors: ["John Newton"],
        sections: [["verse", "Verse 4", "The Lord has promised good to me,\nHis word my hope secures;\nHe will my shield and portion be\nAs long as life endures."]],
      },
    ],
    readings: [
      { book: "PSA", bookName: "Psalms", chapter: 100, start: 1, end: 5 },
      { book: "2CO", bookName: "2 Corinthians", chapter: 9, start: 6, end: 8 },
    ],
    prayer: { title: "Prayer of Thanksgiving", slides: [["Prayer", "Lord, You crown the year with Your goodness. We give You thanks for every gift.", "Psalm 65:11"]] },
    sermon: {
      title: "Sowing and Reaping",
      points: [
        ["1. God gives the increase", "Every harvest begins with His faithfulness.", "Psalm 65:9"],
        ["2. Sow generously", "He which soweth bountifully shall reap also bountifully.", "2 Corinthians 9:6"],
        ["3. Give cheerfully", "God loves a cheerful giver.", "2 Corinthians 9:7"],
      ],
    },
    announcements: [
      ["Harvest auction", "After the service · [Location]"],
      ["Gifts for the food bank", "Tins and dry goods can be left at the front"],
    ],
  },
};

const watchNight: KitSpec = {
  id: "altar.kit.watch-night",
  slug: "watch-night",
  name: "Watch Night & New Year",
  version: "1.0.0",
  added: "2026-12-19",
  description: "Midnight blue and champagne with Cinzel titles: for crossover, Watch Night and New Year services.",
  occasion: "watchnight",
  tier: "free",
  tone: "dark",
  palette: ["#04050c", "#0b1024", "#1f2a52", "#d8c78a"],
  fonts: { heading: CINZEL, body: MONT, scripture: MERRI },
  ink: { text: "#ffffff", heading: "#ffffff", accent: "#d8c78a", footer: "#d8c78a" },
  backgrounds: {
    song: "radial-gradient(ellipse at 50% 0%, #1f2a52 0%, #0b1024 55%, #04050c 100%)",
    scripture: "linear-gradient(180deg, #0b1024 0%, #04050c 100%)",
    presentation: "linear-gradient(160deg, #04050c 0%, #111836 100%)",
    announcement: "linear-gradient(135deg, #04050c 0%, #1a2348 100%)",
    breaker: "radial-gradient(ellipse at 50% 50%, #26336a 0%, #0b1024 55%, #020308 100%)",
  },
  breakerInk: "#ffffff",
  photos: [
    { key: "night-sky", brief: "Starry night sky or city lights at midnight, no fireworks brands or people", uses: ["song", "breaker:welcome", "breaker:countdown"], dim: 0.45 },
    { key: "sparklers", brief: "Golden sparkler or light trails on black, abstract", uses: ["breaker:happy-new-year"], dim: 0.4 },
  ],
  breakers: core("Watch Night Service", "Crossing over with thanksgiving", [
    { key: "countdown", role: "moment", title: "Countdown to midnight", subtitle: "Let us pray into the new year" },
    { key: "happy-new-year", role: "moment", title: "Happy New Year", subtitle: "Behold, I will do a new thing · Isaiah 43:19" },
  ]),
  lowerThirds: {
    panel: lin(180, ["rgba(17,24,54,0.94)", 0], ["rgba(4,5,12,0.94)", 100]),
    text: "#ffffff",
    accent: "#d8c78a",
    tabText: "#04050c",
    occasion: { title: "Year", headline: "Happy New Year", subtext: "[Year] · Behold, I make all things new" },
  },
  sample: {
    songs: [
      {
        title: "O God, Our Help in Ages Past",
        authors: ["Isaac Watts"],
        sections: [
          ["verse", "Verse 1", "O God, our help in ages past,\nOur hope for years to come,\nOur shelter from the stormy blast,\nAnd our eternal home."],
          ["verse", "Verse 2", "Under the shadow of Thy throne\nThy saints have dwelt secure;\nSufficient is Thine arm alone,\nAnd our defence is sure."],
          ["verse", "Verse 3", "Before the hills in order stood,\nOr earth received her frame,\nFrom everlasting Thou art God,\nTo endless years the same."],
        ],
      },
      {
        title: "Amazing Grace",
        authors: ["John Newton"],
        sections: [["verse", "Verse 3", "Through many dangers, toils and snares,\nI have already come;\n’Tis grace hath brought me safe thus far,\nAnd grace will lead me home."]],
      },
    ],
    readings: [
      { book: "LAM", bookName: "Lamentations", chapter: 3, start: 22, end: 23 },
      { book: "ISA", bookName: "Isaiah", chapter: 43, start: 18, end: 19 },
    ],
    prayer: { title: "Prayer of Thanksgiving", slides: [["Prayer", "Faithful God, we thank You for carrying us through this year.", "Lamentations 3:22-23"]] },
    sermon: {
      title: "A New Thing",
      points: [
        ["1. Remember His faithfulness", "His compassions fail not; they are new every morning.", "Lamentations 3:22-23"],
        ["2. Let go of the former things", "Do not dwell on the past.", "Isaiah 43:18"],
        ["3. Watch for the new", "Behold, I will do a new thing.", "Isaiah 43:19"],
      ],
    },
    announcements: [
      ["New Year’s Day service", "[Date] at [time] · All welcome"],
      ["Fasting and prayer week", "Starts [date] · Prayer guide at the welcome desk"],
    ],
  },
};

export function themeKitDesigns(): KitSpec[] {
  return [sundayClean, nightWorship, wedding, communion, baptism, dedication, funeral, ordination, harvest, watchNight];
}
