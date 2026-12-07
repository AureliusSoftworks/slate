export interface SlateLockedRange {
  id: string;
  start: number;
  end: number;
  label: string;
}

interface SlateTextReplacementSpan {
  start: number;
  previousEnd: number;
  nextEnd: number;
}

/**
 * Finds the smallest single replacement that turns previousText into nextText.
 * A coarse autosave may contain more than one keystroke; enclosing them in
 * one span keeps lock movement conservative.
 */
function slateTextReplacementSpan(
  previousText: string,
  nextText: string,
): SlateTextReplacementSpan {
  const sharedLimit = Math.min(previousText.length, nextText.length);
  let start = 0;
  while (
    start < sharedLimit &&
    previousText.charCodeAt(start) === nextText.charCodeAt(start)
  ) {
    start += 1;
  }

  let previousEnd = previousText.length;
  let nextEnd = nextText.length;
  while (
    previousEnd > start &&
    nextEnd > start &&
    previousText.charCodeAt(previousEnd - 1) ===
      nextText.charCodeAt(nextEnd - 1)
  ) {
    previousEnd -= 1;
    nextEnd -= 1;
  }
  return { start, previousEnd, nextEnd };
}

/**
 * Re-anchors half-open manuscript locks after a direct human edit.
 *
 * An insert immediately before a lock moves it. An insert immediately after
 * does not. An edit inside a lock keeps the replacement protected. One coarse
 * autosave that crosses several locks collapses to the first lock.
 */
export function transformSlateLockedRangesForTextEdit(
  previousText: string,
  nextText: string,
  lockedRanges: readonly SlateLockedRange[],
): SlateLockedRange[] {
  if (previousText === nextText || lockedRanges.length === 0) {
    return lockedRanges.map((range) => ({ ...range }));
  }
  const replacement = slateTextReplacementSpan(previousText, nextText);
  const replacementLength = replacement.nextEnd - replacement.start;
  const removedLength = replacement.previousEnd - replacement.start;
  const delta = replacementLength - removedLength;

  const transformed = lockedRanges
    .map((range): SlateLockedRange | null => {
      if (replacement.previousEnd <= range.start) {
        return {
          ...range,
          start: range.start + delta,
          end: range.end + delta,
        };
      }
      if (replacement.start >= range.end) return { ...range };

      const keepsProtectedPrefix = range.start < replacement.start;
      const protectedSuffixLength = Math.max(
        0,
        range.end - replacement.previousEnd,
      );
      const start = keepsProtectedPrefix ? range.start : replacement.start;
      const end = replacement.nextEnd + protectedSuffixLength;
      if (end <= start) return null;
      return { ...range, start, end };
    })
    .filter((range): range is SlateLockedRange => range !== null)
    .map((range) => ({
      ...range,
      start: Math.max(0, Math.min(nextText.length, range.start)),
      end: Math.max(0, Math.min(nextText.length, range.end)),
    }))
    .filter((range) => range.end > range.start)
    .sort((left, right) => left.start - right.start || left.end - right.end);

  const nonOverlapping: SlateLockedRange[] = [];
  for (const range of transformed) {
    const previous = nonOverlapping.at(-1);
    if (!previous || range.start >= previous.end) {
      nonOverlapping.push(range);
      continue;
    }
    previous.end = Math.max(previous.end, range.end);
    if (!previous.label && range.label) previous.label = range.label;
  }
  return nonOverlapping;
}
