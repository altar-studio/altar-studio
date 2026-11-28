/* Parser registry. A new parser style is one module exporting a ParserDef, added to PARSERS; it then
 * appears in Settings → Document import (where its options are configured and it can be made the
 * default) and in the import dialog. */
import type { AppSettings } from "../types";
import type { ParserDef, ParserOptionValues } from "./types";
import { WINNERS } from "./winners";

export const PARSERS: ParserDef[] = [WINNERS];

export const DEFAULT_PARSER_ID = WINNERS.id;

export function parserById(id: string | undefined): ParserDef {
  return PARSERS.find((p) => p.id === id) ?? PARSERS.find((p) => p.id === DEFAULT_PARSER_ID)!;
}

/** The parser chosen in Settings for a target (falls back to Winner's Style). */
export function defaultParserFor(settings: AppSettings, target: "word" | "prayer"): ParserDef {
  const p = parserById(settings.parsers?.defaults?.[target]);
  return p.targets.includes(target) ? p : parserById(DEFAULT_PARSER_ID);
}

/** A parser's options: its defaults, overlaid with what Settings stores. */
export function parserOptions(settings: AppSettings, parser: ParserDef): ParserOptionValues {
  const base: ParserOptionValues = {};
  for (const o of parser.options) base[o.key] = o.default;
  return { ...base, ...(settings.parsers?.options?.[parser.id] ?? {}) };
}

export type { ParserDef, ParserOption, ParserOptionValues } from "./types";
