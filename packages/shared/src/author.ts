import { shapeSlateAuthorVoice, type SlateVoiceSample } from "./voice.js";
import { SLATE_WILDCARD_CATALOG, resolveSlateSpark } from "./wildcards.js";

export interface SlateAuthorQuestion {
  prompt: string;
  /** Closed choices. The writer can also answer in their own words. */
  choices: string[];
}

export type SlateAuthorResult =
  | { kind: "prose"; prose: string; voiceNote: string }
  | { kind: "question"; question: SlateAuthorQuestion; voiceNote: string };

const UNKNOWN_TOKEN = /\{([A-Z][A-Z0-9_]*)\}/g;

function closed(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /[.!?]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Turns a composer brain-dump into resolved prose or a question.
 * Known `{TOKENS}` resolve here, after submit. Ambiguity stays a question
 * instead of a guessed paragraph. The API calls the model with `prose`
 * after this returns. This function does not call a model.
 */
export function authorSlateComposer(
  composer: string,
  roll = 0,
  voice: { enabled: boolean; samples: readonly SlateVoiceSample[] } = { enabled: false, samples: [] },
): SlateAuthorResult {
  const trimmed = composer.trim();
  const voiceNote = voice.enabled
    ? shapeSlateAuthorVoice("", voice.samples, true).note
    : "Voice is off.";
  if (!trimmed) {
    return {
      kind: "question",
      voiceNote,
      question: {
        prompt: "The composer is empty. What should the Author write?",
        choices: [],
      },
    };
  }

  const unknown = [...trimmed.matchAll(UNKNOWN_TOKEN)].find(
    (match) => !(match[1]! in SLATE_WILDCARD_CATALOG),
  );
  if (unknown) {
    return {
      kind: "question",
      question: {
        prompt: `What should {${unknown[1]}} stand for in this passage?`,
        choices: [],
      },
      voiceNote,
    };
  }

  const alternatives = trimmed.match(/^(.+?)\s+or\s+(.+?)\.?$/iu);
  if (
    alternatives &&
    alternatives[1]!.trim().length > 0 &&
    alternatives[1]!.trim().length <= 80 &&
    alternatives[2]!.trim().length > 0 &&
    alternatives[2]!.trim().length <= 80
  ) {
    return {
      kind: "question",
      question: {
        prompt: "Which direction should the Author follow?",
        choices: [alternatives[1]!.trim(), alternatives[2]!.trim()],
      },
      voiceNote,
    };
  }

  if (trimmed.endsWith("?")) {
    return {
      kind: "question",
      question: { prompt: trimmed, choices: [] },
      voiceNote,
    };
  }

  const resolved = resolveSlateSpark(trimmed, roll).resolved;
  const shaped = shapeSlateAuthorVoice(closed(resolved), voice.samples, voice.enabled);
  return { kind: "prose", prose: shaped.prose, voiceNote: shaped.note };
}
