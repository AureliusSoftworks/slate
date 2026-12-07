import {
  SLATE_DETERMINISTIC_MODEL,
  SLATE_DETERMINISTIC_PROVIDER,
  SLATE_SCOPE_WORD_TARGETS,
  type SlateDirectionScope,
} from "./constants.js";
import { slateSha256 } from "./hash.js";

export type SlateRevisionAction =
  | "deepen"
  | "condense"
  | "rewrite"
  | "reframe"
  | "cut"
  | "direct";

export interface SlateProposalDraft {
  proposedText: string;
  provider: typeof SLATE_DETERMINISTIC_PROVIDER;
  model: typeof SLATE_DETERMINISTIC_MODEL;
  contentHash: string;
  wordTarget: number;
}

export interface SlateSceneBriefInput {
  title: string;
  summary: string;
  premise: string;
  direction: string;
  scope: SlateDirectionScope;
}

function sentences(value: string): string[] {
  return value
    .split(/(?<=[.!?])\s+/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function ensurePeriod(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /[.!?]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Local draft used when no prose model is called. The result is a proposal,
 * not manuscript evidence, until the writer accepts it.
 */
export function composeDeterministicDraft(
  input: SlateSceneBriefInput,
): SlateProposalDraft {
  const wordTarget = SLATE_SCOPE_WORD_TARGETS[input.scope];
  const premise = ensurePeriod(input.premise || input.summary || input.title);
  const aim = ensurePeriod(input.direction || input.summary || input.title);
  const proposedText = [
    premise,
    `${input.title.trim() || "The scene"} holds still long enough for the next pressure to show.`,
    aim && aim !== premise ? aim : "",
  ]
    .filter((part) => part.length > 0)
    .join(" ");
  return receipt(proposedText, wordTarget);
}

/** Local revision preview. The manuscript does not change until acceptance. */
export function composeDeterministicRevision(input: {
  action: SlateRevisionAction;
  originalText: string;
  direction: string;
  scope: SlateDirectionScope;
}): SlateProposalDraft {
  const wordTarget = SLATE_SCOPE_WORD_TARGETS[input.scope];
  const original = input.originalText.trim();
  const parts = sentences(original);
  const lead = parts[0] ?? original;
  const direction = ensurePeriod(input.direction);
  let proposedText = original;
  switch (input.action) {
    case "deepen":
      proposedText = `${original}${original ? " " : ""}The moment stays long enough to notice what the room is withholding.`;
      break;
    case "condense":
      proposedText = lead;
      break;
    case "rewrite":
      proposedText = parts.length > 1 ? [...parts.slice(1), parts[0]!].join(" ") : lead;
      break;
    case "reframe":
      proposedText = `From the other side of the room, ${lead.charAt(0).toLowerCase()}${lead.slice(1)}`;
      break;
    case "cut":
      proposedText = "";
      break;
    case "direct":
      proposedText = [original, direction].filter((part) => part.length > 0).join(" ");
      break;
    default: {
      const unknown: never = input.action;
      throw new Error(`Unknown revision action: ${String(unknown)}`);
    }
  }
  return receipt(proposedText, wordTarget);
}

function receipt(proposedText: string, wordTarget: number): SlateProposalDraft {
  return {
    proposedText,
    provider: SLATE_DETERMINISTIC_PROVIDER,
    model: SLATE_DETERMINISTIC_MODEL,
    contentHash: slateSha256(proposedText),
    wordTarget,
  };
}

/** A small spine the writer can rearrange before any drafting. */
export function proposeSpine(spark: string): Array<{
  kind: "act" | "chapter" | "scene";
  title: string;
  summary: string;
}> {
  const line = spark.replace(/\s+/gu, " ").trim();
  return [
    { kind: "act", title: "Act I", summary: "The story opens." },
    {
      kind: "chapter",
      title: "Chapter One",
      summary: line.slice(0, 180) || "The first movement.",
    },
    {
      kind: "scene",
      title: "Opening scene",
      summary: line.slice(0, 240) || "Where the draft begins.",
    },
  ];
}

/** Premise text derived only from the spark. Import never blends into this. */
export function proposePremise(spark: string): string {
  const trimmed = spark.trim();
  if (!trimmed) return "";
  const first = sentences(trimmed)[0] ?? trimmed;
  return ensurePeriod(first);
}
