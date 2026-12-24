import { SLATE_RECOMMENDER_MAX_CHARACTERS } from "./constants.js";
import { SLATE_VOICE_LOCAL_NOTE, slateVoiceKeepsToken, type SlateVoiceSample } from "./voice.js";

/** Small local fixes. These are proposals, not a remote model. */
export const SLATE_PROOF_FIXES = Object.freeze([
  { from: "teh", to: "the" },
  { from: "recieve", to: "receive" },
  { from: "seperate", to: "separate" },
]);

export type SlateProofPermission = "ask" | "project" | "always";

export type SlateProofreading =
  | {
      lane: "recommender";
      from: string;
      to: string;
      /** Bracketed replacement, for a short selection. */
      bracket: string;
    }
  | {
      lane: "proofreader";
      from: string;
      to: string;
    }
  | { lane: "clear"; note?: string };

function applyFixes(text: string): { next: string; from: string; to: string } | null {
  for (const fix of SLATE_PROOF_FIXES) {
    const pattern = new RegExp(`\\b${fix.from}\\b`, "i");
    const found = text.match(pattern);
    if (!found || found.index === undefined) continue;
    const next =
      text.slice(0, found.index) + fix.to + text.slice(found.index + found[0].length);
    return { next, from: found[0], to: fix.to };
  }
  return null;
}

/**
 * A short selection becomes one bracketed recommender edit.
 * A longer selection is the proofreader lane. This local dictionary fill is what
 * the assistant can quote. The desk's proofreader call uses the stored provider
 * instead of this fill.
 */
export function proofreadSlateSelection(
  selection: string,
  maxCharacters = SLATE_RECOMMENDER_MAX_CHARACTERS,
  voice: { enabled: boolean; samples: readonly SlateVoiceSample[] } = { enabled: false, samples: [] },
): SlateProofreading {
  const text = selection;
  if (!text.trim()) return { lane: "clear" };
  const fix = applyFixes(text);
  if (!fix || fix.next === text) return { lane: "clear" };
  if (slateVoiceKeepsToken(fix.from, voice.samples, voice.enabled)) {
    return {
      lane: "clear",
      note: `Proofreader left “${fix.from}” because you repeat it in other projects. ${SLATE_VOICE_LOCAL_NOTE}`,
    };
  }
  if (text.length <= maxCharacters) {
    return {
      lane: "recommender",
      from: fix.from,
      to: fix.to,
      bracket: `[${fix.from}] → [${fix.to}]`,
    };
  }
  let proposed = text;
  let guard = 0;
  while (guard < 20) {
    const step = applyFixes(proposed);
    if (!step) break;
    proposed = step.next;
    guard += 1;
  }
  return { lane: "proofreader", from: text, to: proposed };
}

/**
 * A change is cosmetic when the words stay the same and only punctuation or spacing moves.
 * The comma before “though” is optional. It is not a correction.
 */
export function slateProofChangeIsCosmetic(from: string, to: string): boolean {
  if (from === to) return false;
  return proofWords(from) === proofWords(to);
}

function proofWords(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Suggestion for any text field. Null when the field has no small fix. */
export function slateInputSuggestion(value: string): string | null {
  const fix = applyFixes(value);
  if (!fix) return null;
  return fix.to;
}

export function parseSlateProofDefault(toml: string): SlateProofPermission {
  const match = toml.match(/^\s*default\s*=\s*"(ask|project|always)"\s*$/m);
  if (!match) return "ask";
  if (match[1] === "project" || match[1] === "always") return match[1];
  return "ask";
}
