import { slateSha256 } from "./hash.js";

export const SLATE_CONTRACT_BLOCK_CHARACTERS = 800;

export interface SlateContractChunk {
  id: string;
  text: string;
}

export interface SlateContractLink {
  from: string;
  to: string;
  reason: string;
}

export interface SlateContractFact {
  key: string;
  value: string;
}

export interface SlateContractFile {
  name: string;
  contentHash: string;
  dataBlock: string;
}

export interface SlateContractMap {
  chunks: SlateContractChunk[];
  links: SlateContractLink[];
  keywords: string[];
}

const STOP = new Set([
  "about", "after", "again", "could", "their", "there", "these", "those", "which", "while", "would",
]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 5 && !STOP.has(word));
}

/** Paragraphs become chunks. Shared words and writer facts become links. */
export function projectSlateContractMap(input: {
  prose: string;
  facts: readonly SlateContractFact[];
  files: readonly SlateContractFile[];
}): SlateContractMap {
  const pieces = input.prose
    .split(/\n\s*\n/u)
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
  const chunks = pieces.map((text, index) => ({ id: `chunk-${index + 1}`, text }));
  const keywordCounts = new Map<string, number>();
  for (const chunk of chunks) {
    for (const word of new Set(words(chunk.text))) {
      keywordCounts.set(word, (keywordCounts.get(word) ?? 0) + 1);
    }
  }
  for (const fact of input.facts) {
    for (const word of words(`${fact.key} ${fact.value}`)) {
      keywordCounts.set(word, (keywordCounts.get(word) ?? 0) + 1);
    }
  }
  const keywords = [...keywordCounts.keys()].sort();
  const links: SlateContractLink[] = [];
  for (let index = 1; index < chunks.length; index += 1) {
    links.push({
      from: chunks[index - 1]!.id,
      to: chunks[index]!.id,
      reason: "follows",
    });
  }
  for (let left = 0; left < chunks.length; left += 1) {
    for (let right = left + 1; right < chunks.length; right += 1) {
      const shared = words(chunks[left]!.text).find((word) =>
        words(chunks[right]!.text).includes(word),
      );
      if (shared) {
        links.push({ from: chunks[left]!.id, to: chunks[right]!.id, reason: shared });
      }
      const fact = input.facts.find(
        (item) =>
          chunks[left]!.text.toLowerCase().includes(item.value.toLowerCase()) &&
          chunks[right]!.text.toLowerCase().includes(item.value.toLowerCase()),
      );
      if (fact) {
        links.push({ from: chunks[left]!.id, to: chunks[right]!.id, reason: fact.key });
      }
    }
  }
  for (const file of input.files) {
    if (file.dataBlock.trim()) keywords.push(file.name.toLowerCase());
  }
  return { chunks, links, keywords: [...new Set(keywords)].sort() };
}

/** A file becomes a data block. The same bytes keep the same hash. */
export function slateFileDataBlock(name: string, contents: string): SlateContractFile {
  const contentHash = slateSha256(contents);
  const printable = !contents.includes("\u0000");
  const dataBlock = printable
    ? contents.trim().slice(0, SLATE_CONTRACT_BLOCK_CHARACTERS)
    : `${name} (${contents.length} bytes)`;
  return { name, contentHash, dataBlock };
}
