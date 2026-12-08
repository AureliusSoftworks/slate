export const SLATE_ASSISTANT_PAUSE_MS = 45_000;

export type SlateAssistantIntent =
  | { kind: "keys" }
  | { kind: "memory"; rule: string }
  | { kind: "ask-author" }
  | { kind: "ask-proofreader" }
  | { kind: "whiteboard" }
  | { kind: "follow" };

/**
 * The assistant only routes. It does not write the manuscript.
 * "Save that to memory" keeps the previous assistant line as a rule.
 */
export function interpretSlateAssistant(
  message: string,
  previousAssistantLine: string,
): SlateAssistantIntent {
  const text = message.trim();
  const lower = text.toLowerCase();
  if (/api key|sign in|subscription/.test(lower)) return { kind: "keys" };
  if (/save that to memory/.test(lower)) {
    const inline = text.replace(/save that to memory/i, "").replace(/^[:\s-]+/, "").trim();
    return { kind: "memory", rule: inline || previousAssistantLine.trim() };
  }
  if (/whiteboard|mind map/.test(lower)) return { kind: "whiteboard" };
  if (/proof|correct|typo/.test(lower)) return { kind: "ask-proofreader" };
  if (/write|author|draft/.test(lower)) return { kind: "ask-author" };
  return { kind: "follow" };
}

/** Local reply that quotes the page or the selection. It is not model prose. */
export function followSlatePage(input: {
  sectionTitle: string;
  pageText: string;
  selection: string;
}): string {
  const page = input.pageText.trim().slice(0, 280);
  if (input.selection.trim()) {
    return `I'm with you in “${input.sectionTitle}”. The selection is “${input.selection.trim().slice(0, 180)}”. I won't change the manuscript. I can ask the Author or the Proofreader.`;
  }
  return `I'm with you in “${input.sectionTitle}”. On the page: “${page || "The page is still empty."}” I won't change the manuscript. I can ask the Author or the Proofreader.`;
}
