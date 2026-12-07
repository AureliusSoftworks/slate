/** Slate's own spark tokens. This is not a chat-shortcut catalog. */
export const SLATE_WILDCARD_CATALOG = Object.freeze({
  PLACE: ["the winter harbor", "a glass orchard", "the last station"],
  NAME: ["Mara Voss", "Ellis Quinn", "Ivo Hale"],
  OBJECT: ["a brass key", "a torn letter", "a cold lantern"],
  WEATHER: ["hard rain", "thin fog", "clear cold"],
  HOUR: ["just before dawn", "dusk", "after midnight"],
});

export type SlateWildcardName = keyof typeof SLATE_WILDCARD_CATALOG;

const TOKEN_RE = /\{([A-Z][A-Z0-9_]*)\}/g;

export interface SlateResolvedSpark {
  template: string;
  resolved: string;
  tokens: Array<{ token: SlateWildcardName; value: string }>;
}

function pick(name: SlateWildcardName, roll: number): string {
  const options = SLATE_WILDCARD_CATALOG[name];
  const index = ((roll % options.length) + options.length) % options.length;
  return options[index]!;
}

/**
 * Resolves uppercase {WILDCARD} tokens. Unknown tokens stay literal.
 * `roll` shifts every token together so a reroll is deterministic.
 */
export function resolveSlateSpark(template: string, roll: number): SlateResolvedSpark {
  const tokens: SlateResolvedSpark["tokens"] = [];
  const resolved = template.replace(TOKEN_RE, (raw, name: string) => {
    if (!(name in SLATE_WILDCARD_CATALOG)) return raw;
    const token = name as SlateWildcardName;
    const value = pick(token, roll + tokens.length);
    tokens.push({ token, value });
    return value;
  });
  return { template, resolved, tokens };
}

/** Story-aware working title from a spark when the writer did not supply one. */
export function workingTitleFromSpark(spark: string): string {
  const cleaned = spark
    .replace(TOKEN_RE, " ")
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/u)
    .filter((word) => word.length > 2)
    .slice(0, 4);
  if (cleaned.length === 0) return "Untitled story";
  return cleaned
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}
