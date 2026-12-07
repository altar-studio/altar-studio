# Converts Bible SuperSearch JSON exports (bibles_json_6.0) into altar-bible/1 packs.
#
#   Bundled with the app:  python3 scripts/convert-supersearch-bibles.py bundled <bibles_json_6.0 dir> src/assets/bible
#                          (then list the pack in BUNDLED_BIBLES in src/lib/bundledBible.ts)
#   Website library:       python3 scripts/convert-supersearch-bibles.py library <bibles_json_6.0 dir> <out dir>
#                          writes <id>.json per Bible plus index.json; upload with
#                          node scripts/upload-bible-library.mjs <out dir>
#
# Only public-domain texts belong in either list. Study editions (Strong's numbers, parsed Greek)
# are left out: their markup is not meant for the screen.
import collections, json, os, re, sys

IDS = "GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV".split()
PD = "Public domain"
REDIST = "Redistributable."

# src, id, name, abbreviation, language code, version, copyright, brackets:
#   True keeps them, False drops the brackets of [supplied words], "none" drops every bracket
BUNDLED = [
    ("FR-French/epee.json", "epee", "La Bible de l'Épée", "Épée", "fr", "2005", PD, True),
    ("FR-French/martin.json", "martin", "Bible Martin", "Martin", "fr", "1744", PD + " (David Martin, 1744)", "none"),
    ("FR-French/oster.json", "oster", "Bible Ostervald", "Ostervald", "fr", "1996", PD, True),
    ("FR-French/segond_1910.json", "segond_1910", "Louis Segond 1910", "LSG", "fr", "1910", PD + " (Louis Segond, 1910)", True),
    ("CS-Czech/bkr.json", "bkr", "Bible kralická", "BKR", "cs", "1613", PD + " (Bible kralická, 1613)", True),
]

LIBRARY = [
    ("AR-Arabic/svd.json", "svd", "Smith & Van Dyke", "SVD", "ar", "1865", PD, False),
    ("DE-German/elberfelder_1871.json", "elberfelder_1871", "Elberfelder 1871", "ELB1871", "de", "1871", PD, False),
    ("DE-German/luther.json", "luther", "Luther Bible 1545", "LUT1545", "de", "1545", PD, False),
    ("DE-German/luther_1912.json", "luther_1912", "Luther Bible 1912", "LUT1912", "de", "1912", PD, False),
    ("EN-English/asv.json", "asv", "American Standard Version", "ASV", "en", "1901", PD, False),
    ("EN-English/web.json", "web", "World English Bible", "WEB", "en", "2006", PD, False),
    ("EN-English/geneva.json", "geneva", "Geneva Bible", "GNV", "en", "1587", PD, False),
    ("EN-English/bishops.json", "bishops", "Bishops' Bible", "Bishops", "en", "1568", PD, False),
    ("EN-English/coverdale.json", "coverdale", "Coverdale Bible", "Coverdale", "en", "1535", PD, False),
    ("EN-English/tyndale.json", "tyndale", "Tyndale Bible", "Tyndale", "en", "1534", PD, False),
    ("ES-Spanish/rv_1909.json", "rv_1909", "Reina-Valera 1909", "RV1909", "es", "1909", PD, False),
    ("ES-Spanish/rv_1858.json", "rv_1858", "Reina-Valera 1858", "RV1858", "es", "1858", PD, False),
    ("ES-Spanish/sagradas.json", "sagradas", "Sagradas Escrituras 1569", "SE1569", "es", "1569", PD, False),
    ("FA-Persian/opt.json", "opt", "Old Persian Translation", "OPV", "fa", "1895", PD, False),
    ("FI-Finnish/finn.json", "finn", "Biblia 1776", "FIN1776", "fi", "1776", PD, False),
    ("GRC-Greek/tr.json", "tr", "Textus Receptus", "TR", "grc", "1550/1894", PD, False),
    ("HE-Hebrew/he_modern.json", "he_modern", "Modern Hebrew (Delitzsch)", "HEB", "he", "19th century", PD, False),
    ("HE-Hebrew/wlc.json", "wlc", "Westminster Leningrad Codex", "WLC", "he", "", PD, True),
    ("HT-Haitian,_Haitian_Creole/hcv.json", "hcv", "Haitian Creole Version", "HCV", "ht", "", PD, False),
    ("HU-Hungarian/karoli.json", "karoli", "Károli Bible", "Károli", "hu", "1590", PD, False),
    ("ID-Indonesian/indo_tm.json", "indo_tm", "Terjemahan Lama", "TL", "id", "1954/1965", PD, False),
    ("IT-Italian/diodati.json", "diodati", "Diodati Bible", "Diodati", "it", "1649", PD, False),
    ("JA-Japanese/kougo.json", "kougo", "Kougo-yaku (Colloquial Japanese)", "Kougo", "ja", "1954/1955", PD, False),
    ("JA-Japanese/bungo.json", "bungo", "Bungo-yaku (Classical Japanese)", "Bungo", "ja", "1950/1953", PD, False),
    ("KO-Korean/korean.json", "korean", "Korean Revised Version", "KRV", "ko", "1961", PD, False),
    ("LV-Latvian/lv_gluck_8.json", "lv_gluck_8", "Glück Bible (8th edition)", "Glück", "lv", "", PD, False),
    ("MI-Maori/maori.json", "maori", "Maori Bible", "Maori", "mi", "", PD, False),
    ("MY-Burmese/my_judson.json", "my_judson", "Judson Bible", "Judson", "my", "1840", PD, False),
    ("NL-Dutch/stve.json", "stve", "Statenvertaling", "SV", "nl", "1637", PD, False),
    ("PL-Polish/polbg.json", "polbg", "Biblia Gdańska", "BG", "pl", "1881", PD, False),
    ("PT-Portuguese/almeida_rc.json", "almeida_rc", "Almeida Revista e Corrigida", "ARC", "pt", "", PD, False),
    ("RO-Romanian/cornilescu.json", "cornilescu", "Cornilescu Bible", "Cornilescu", "ro", "1924", PD, False),
    ("RU-Russian/synodal.json", "synodal", "Russian Synodal Translation", "RST", "ru", "1876", PD, False),
    ("SQ-Albanian/albanian.json", "albanian", "Albanian Bible", "ALB", "sq", "", PD, False),
    ("SW-Swahili/swahili.json", "swahili", "Swahili New Testament", "SWNT", "sw", "", PD, False),
    ("TL-Tagalog/tagab.json", "tagab", "Ang Biblia", "ABTAG", "tl", "1905", PD, False),
    ("TR-Turkish/turkish.json", "turkish", "Turkish Bible", "TURK", "tr", "", PD, False),
    ("VI-Vietnamese/cadman.json", "cadman", "Vietnamese Bible (Cadman)", "VI1934", "vi", "1934", PD, False),
    ("ZH-Chinese/chinese_union_simp.json", "chinese_union_simp", "Chinese Union Version (Simplified)", "CUVS", "zh", "1919", PD, False),
    ("ZH-Chinese/chinese_union_trad.json", "chinese_union_trad", "Chinese Union Version (Traditional)", "CUVT", "zh", "1919", PD, False),
]

LANGUAGES = {
    "ar": "Arabic", "cs": "Czech", "de": "German", "en": "English", "es": "Spanish", "fa": "Persian", "fi": "Finnish",
    "fr": "French", "grc": "Greek (Koine)", "he": "Hebrew", "ht": "Haitian Creole", "hu": "Hungarian", "id": "Indonesian",
    "it": "Italian", "ja": "Japanese", "ko": "Korean", "lv": "Latvian", "mi": "Maori", "my": "Burmese", "nl": "Dutch",
    "pl": "Polish", "pt": "Portuguese", "ro": "Romanian", "ru": "Russian", "sq": "Albanian", "sw": "Swahili",
    "tl": "Tagalog", "tr": "Turkish", "vi": "Vietnamese", "zh": "Chinese",
}
RTL = {"ar", "fa", "he"}
CJK = "\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef"


def clean(text, keep_brackets):
    t = re.sub(r"<[^>]*>", " ", text).replace("¶", " ")
    t = re.sub(r"\([HG]\d+[-:]\d+\)", " ", t)  # original-language verse numbers, e.g. (H13-1)
    t = re.sub(r"\s*/a?>", " ", t)  # fragments of broken tags
    t = t.replace("{", "").replace("}", "")
    if keep_brackets == "none":
        t = t.replace("[", "").replace("]", "")
    elif not keep_brackets:
        # [supplied words] → supplied words; leaves notes like "[ (Numbers 1:55) … ]" alone.
        t = re.sub(r"\[([^\[\]()]*)\]", r"\1", t)
    t = " ".join(t.split())
    # Some sources space out every Chinese character.
    return re.sub(f"(?<=[{CJK}]) (?=[{CJK}])", "", t)


def convert(src_dir, spec):
    src, pid, name, abbr, lang, ver, cr, keep = spec
    d = json.load(open(os.path.join(src_dir, src), encoding="utf-8"))
    books = {}
    for v in d["verses"]:
        b, c, n = int(v["book"]), int(v["chapter"]), int(v["verse"])
        if not 1 <= b <= 66 or c < 1 or n < 1:
            continue
        bk = books.setdefault(b, {"name": (v.get("book_name") or IDS[b - 1]).strip(), "ch": collections.defaultdict(dict)})
        bk["ch"][c].setdefault(n, clean(v["text"], keep))
    out_books = []
    for b in sorted(books):
        ch = books[b]["ch"]
        chapters = [[ch[c].get(n, "") for n in range(1, max(ch[c]) + 1)] if ch[c] else [] for c in range(1, max(ch) + 1)]
        out_books.append({"id": IDS[b - 1], "name": books[b]["name"], "chapters": chapters})
    rights = {
        "copyright": cr,
        "redistribution": REDIST,
        "attribution": abbr,
        "source": "Bible SuperSearch export (" + d["metadata"]["module"] + ")",
    }
    pack = {"format": "altar-bible/1", "id": pid, "name": name, "abbreviation": abbr, "language": lang,
            "version": ver, "rights": rights, "books": out_books}
    stats = {
        "nativeName": " ".join((d["metadata"].get("name") or "").split()),
        "books": len(out_books),
        "verses": sum(1 for bk in out_books for c in bk["chapters"] for t in c if t),
        "ot": any(IDS.index(bk["id"]) < 39 for bk in out_books),
        "nt": any(IDS.index(bk["id"]) >= 39 for bk in out_books),
    }
    return pack, stats


def main():
    mode, src_dir, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    specs = {"bundled": BUNDLED, "library": LIBRARY}[mode]
    os.makedirs(out_dir, exist_ok=True)
    index = []
    for spec in specs:
        pack, stats = convert(src_dir, spec)
        data = json.dumps(pack, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        with open(os.path.join(out_dir, pack["id"] + ".json"), "wb") as f:
            f.write(data)
        lang = pack["language"]
        coverage = "Old & New Testament" if stats["ot"] and stats["nt"] else ("New Testament" if stats["nt"] else "Old Testament")
        if stats["books"] not in (66, 39, 27):
            coverage = f"Partial ({stats['books']} books)"
        index.append({
            "id": pack["id"], "name": pack["name"], "nativeName": stats["nativeName"], "abbreviation": pack["abbreviation"],
            "language": lang, "languageName": LANGUAGES.get(lang, lang), "rtl": lang in RTL, "version": pack["version"],
            "coverage": coverage, "books": stats["books"], "verses": stats["verses"], "bytes": len(data),
            "file": pack["id"] + ".json", "copyright": pack["rights"]["copyright"],
        })
        print(f"{pack['id']:<20} {stats['books']:>2} books {stats['verses']:>6} verses {len(data) / 1e6:5.1f} MB  {coverage}")
    if mode == "library":
        index.sort(key=lambda b: (b["languageName"], b["name"]))
        with open(os.path.join(out_dir, "index.json"), "w", encoding="utf-8") as f:
            json.dump({"format": "altar-bible-library/1", "bibles": index}, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
