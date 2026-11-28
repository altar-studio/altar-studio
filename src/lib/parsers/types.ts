/* Shared shapes for document parsers: the reviewable blocks a parser classifies, and the
 * resources it proposes. Each parser style lives in its own module and registers in ./index. */
import type { DocBlock } from "../api";
import type { PresentationData, SongData } from "../types";

export type ImportTarget = "word" | "prayer" | "song" | "hymn" | "mixed";

/** What a block becomes. `scripture` is a passage reference line ("1 John 5:14-15"), `verse` the
 *  quoted text of that passage as the document gives it. */
export type BlockRole = "title" | "heading" | "point" | "body" | "lyrics" | "scripture" | "verse" | "note" | "ignore";

export interface ReviewBlock {
  id: string;
  text: string;
  role: BlockRole;
  level: number;
  locator: string;
  kind: DocBlock["kind"];
  refs: string[];
}

export interface Provenance {
  filename: string;
  hash: string;
}

export interface Generated {
  key: string;
  kind: "song" | "presentation";
  title: string;
  data: SongData | PresentationData;
  blockIds: string[];
  warnings: string[];
  pendingRefs: string[];
}

/** A configurable setting of a parser, rendered generically in Settings → Document import. */
export type ParserOption =
  | { key: string; type: "boolean"; label: string; hint?: string; default: boolean }
  | { key: string; type: "number"; label: string; hint?: string; default: number; min: number; max: number }
  | { key: string; type: "select"; label: string; hint?: string; default: string; options: { value: string; label: string }[] };

export type ParserOptionValues = Record<string, boolean | number | string>;

/** A parser style for sermons ("The Word") and prayers. */
export interface ParserDef {
  id: string;
  name: string;
  description: string;
  /** Targets this parser handles; songs and hymns use the lyrics parser. */
  targets: ("word" | "prayer")[];
  options: ParserOption[];
  proposeRoles: (blocks: ReviewBlock[], target: "word" | "prayer", opts: ParserOptionValues) => ReviewBlock[];
  generate: (blocks: ReviewBlock[], target: "word" | "prayer", prov: Provenance, opts: ParserOptionValues) => Generated;
}
