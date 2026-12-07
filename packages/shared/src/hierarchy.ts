export type SlateSectionKind = "act" | "chapter" | "scene" | "imported";

export interface SlateHierarchySection {
  id: string;
  kind: SlateSectionKind;
  parentSectionId: string | null;
}

export interface SlateHierarchyProjection<T extends SlateHierarchySection> {
  rows: T[];
  changed: boolean;
}

/**
 * Projects a flat ordered plan into parent links.
 *
 * An act opens the current act and closes the prior chapter. A chapter
 * belongs to the current act. A scene belongs to the current chapter, then
 * the current act. Chapters without an act, and scenes without a container,
 * stay at the root. Imported material is a root boundary. Stable order is
 * the caller's responsibility; this function does not reorder.
 */
export function projectSlateSectionHierarchy<T extends SlateHierarchySection>(
  rows: readonly T[],
): SlateHierarchyProjection<T> {
  let activeActId: string | null = null;
  let activeChapterId: string | null = null;
  let changed = false;
  const projected = rows.map((row) => {
    let parentSectionId: string | null;
    if (row.kind === "act") {
      parentSectionId = null;
      activeActId = row.id;
      activeChapterId = null;
    } else if (row.kind === "chapter") {
      parentSectionId = activeActId;
      activeChapterId = row.id;
    } else if (row.kind === "scene") {
      parentSectionId = activeChapterId ?? activeActId;
    } else if (row.kind === "imported") {
      parentSectionId = null;
      activeActId = null;
      activeChapterId = null;
    } else {
      const unknownKind: never = row.kind;
      throw new Error(`Unknown section kind: ${String(unknownKind)}`);
    }
    if (row.parentSectionId === parentSectionId) return row;
    changed = true;
    return { ...row, parentSectionId };
  });
  return { rows: projected, changed };
}
