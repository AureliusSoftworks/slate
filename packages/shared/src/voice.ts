export const SLATE_VOICE_SAMPLE_LIMIT = 40;

/** This checkout has no vector store. Voice must not claim a trained model. */
export const SLATE_VOICE_VECTOR_STORE = false;

export const SLATE_VOICE_LOCAL_NOTE =
  "Local samples only. This checkout has no vector store, so nothing was embedded or trained.";

export interface SlateVoiceSample {
  projectId: string;
  text: string;
}

export type SlateVoiceEnding = "." | "!" | "?" | "";

/** Majority ending among the writer's own sentences. Empty means they often leave it off. */
export function slateVoiceEnding(samples: readonly SlateVoiceSample[]): SlateVoiceEnding {
  const tally = new Map<SlateVoiceEnding, number>();
  for (const sample of samples) {
    for (const sentence of sample.text.split(/(?<=[.!?])\s+/u)) {
      const trimmed = sentence.trim();
      if (!trimmed) continue;
      const last = trimmed.at(-1);
      const ending: SlateVoiceEnding = last === "!" || last === "?" || last === "." ? last : "";
      tally.set(ending, (tally.get(ending) ?? 0) + 1);
    }
  }
  let winner: SlateVoiceEnding = ".";
  let count = -1;
  for (const [ending, seen] of tally) {
    if (seen > count) {
      winner = ending;
      count = seen;
    }
  }
  return count < 0 ? "." : winner;
}

/**
 * Apply one measured habit from local samples. This is not a model call.
 * When voice is off, the prose is unchanged.
 */
export function shapeSlateAuthorVoice(
  prose: string,
  samples: readonly SlateVoiceSample[],
  enabled: boolean,
): { prose: string; note: string } {
  if (!enabled) return { prose, note: "Voice is off." };
  if (samples.length === 0) {
    return { prose, note: `Voice is on. No samples yet. ${SLATE_VOICE_LOCAL_NOTE}` };
  }
  const ending = slateVoiceEnding(samples);
  const base = prose.replace(/[.!?]+$/u, "");
  const next = ending ? `${base}${ending}` : base;
  const projects = new Set(samples.map((sample) => sample.projectId)).size;
  return {
    prose: next,
    note: `Author matched ending punctuation from ${samples.length} local samples across ${projects} projects. ${SLATE_VOICE_LOCAL_NOTE}`,
  };
}

/**
 * If the writer repeats a token in their samples, the Proofreader leaves it.
 * That is a sample match, not a trained style model.
 */
export function slateVoiceKeepsToken(
  token: string,
  samples: readonly SlateVoiceSample[],
  enabled: boolean,
): boolean {
  if (!enabled) return false;
  const needle = token.toLowerCase();
  let seen = 0;
  for (const sample of samples) {
    const hits = sample.text.toLowerCase().match(new RegExp(`\\b${needle}\\b`, "g"));
    seen += hits?.length ?? 0;
    if (seen >= 2) return true;
  }
  return false;
}
