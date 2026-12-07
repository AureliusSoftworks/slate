import { slateCanonicalJson, slateSha256 } from "./hash.js";

export interface SlateTextNode {
  type: "text";
  text: string;
}

export interface SlateBlockNode {
  type: "paragraph";
  attrs: { blockId: string };
  content: SlateTextNode[];
}

/** Versioned rich document for one section. Block ids stay stable across edits. */
export interface SlateSectionDocumentV1 {
  version: 1;
  content: SlateBlockNode[];
}

export interface SlateSectionHashes {
  documentHash: string;
  proseHash: string;
  prose: string;
}

/**
 * Plain-text projection used by autosave, proposals, and source snapshots.
 * Formatting marks are absent, so a formatting-only edit is not a prose change.
 */
export function slateSectionDocumentToPlainText(
  document: SlateSectionDocumentV1,
): string {
  return document.content
    .map((block) => block.content.map((node) => node.text).join(""))
    .join("\n\n");
}

/** Hashes the document and its prose projection separately. */
export function hashSlateSectionDocument(
  document: SlateSectionDocumentV1,
): SlateSectionHashes {
  const prose = slateSectionDocumentToPlainText(document);
  return {
    documentHash: slateSha256(slateCanonicalJson(document)),
    proseHash: slateSha256(prose),
    prose,
  };
}

function newBlockId(prefix: string, index: number): string {
  return `${prefix}-b${index}`;
}

/**
 * Builds a rich document from prose. Unchanged paragraphs keep their block ids
 * so a later block-relative anchor can survive surrounding edits.
 */
export function documentFromProse(
  prose: string,
  previous: SlateSectionDocumentV1 | null,
  idPrefix: string,
): SlateSectionDocumentV1 {
  const parts = prose.length === 0 ? [""] : prose.split("\n\n");
  const previousBlocks = previous?.content ?? [];
  const used = new Set<number>();
  const content = parts.map((text, index) => {
    const reusable = previousBlocks.findIndex(
      (block, blockIndex) =>
        !used.has(blockIndex) &&
        block.content.map((node) => node.text).join("") === text,
    );
    if (reusable >= 0) {
      used.add(reusable);
      const block = previousBlocks[reusable]!;
      return {
        type: "paragraph" as const,
        attrs: { blockId: block.attrs.blockId },
        content: text.length === 0 ? [] : [{ type: "text" as const, text }],
      };
    }
    return {
      type: "paragraph" as const,
      attrs: { blockId: newBlockId(idPrefix, index) },
      content: text.length === 0 ? [] : [{ type: "text" as const, text }],
    };
  });
  return { version: 1, content };
}
