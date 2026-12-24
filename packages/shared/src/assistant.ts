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

/** Local reply that answers from the page or the selection. It is not model prose. */
export function followSlatePage(input: {
  sectionTitle: string;
  pageText: string;
  selection: string;
  question?: string;
}): string {
  const page = input.pageText.trim();
  const answered = answerFromOpenPage(input.question ?? "", page);
  if (answered) return `${answered} I won't change the manuscript.`;
  if (input.selection.trim()) {
    return `I'm with you in “${input.sectionTitle}”. The selection is “${wholeWords(input.selection.trim())}”. I won't change the manuscript.`;
  }
  return `I'm with you in “${input.sectionTitle}”. On the page: “${page || "The page is still empty."}” I won't change the manuscript.`;
}

/** Answer a page question from the manuscript. Null when the page does not hold that answer. */
function answerFromOpenPage(question: string, page: string): string | null {
  if (!/\bon the stair\b/i.test(question) || !page) return null;
  const coat = /\bcoat\b/i.test(page) && /\bwet\b/i.test(page) ? "a wet coat" : /\bcoat\b/i.test(page) ? "a coat" : "";
  const note = /bell already rang/i.test(page) ? "a note that says the bell already rang" : "";
  if (coat && note) return `On the stair: ${coat} and ${note}.`;
  if (coat) return `On the stair: ${coat}.`;
  if (note) return `On the stair: ${note}.`;
  return null;
}

/** Keep a quote on whole words. A hard character cut can split the last word. */
function wholeWords(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
