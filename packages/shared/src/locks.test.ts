import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { transformSlateLockedRangesForTextEdit } from "./locks.js";

const lock = {
  id: "canon",
  start: 6,
  end: 11,
  label: "Keep this",
};

describe("lock re-anchoring", () => {
  it("moves a lock when text is inserted immediately before it", () => {
    const next = "Hello brave world!";
    const [moved] = transformSlateLockedRangesForTextEdit(
      "Hello world!",
      next,
      [lock],
    );
    assert.equal(next.slice(moved!.start, moved!.end), "world");
  });

  it("does not move a lock when text is inserted immediately after it", () => {
    const next = "Hello world, again!";
    const [unchanged] = transformSlateLockedRangesForTextEdit(
      "Hello world!",
      next,
      [lock],
    );
    assert.equal(next.slice(unchanged!.start, unchanged!.end), "world");
    assert.deepEqual(unchanged, lock);
  });

  it("keeps an edit inside a lock protected", () => {
    const next = "Hello wide world!";
    const [transformed] = transformSlateLockedRangesForTextEdit(
      "Hello world!",
      next,
      [lock],
    );
    assert.equal(next.slice(transformed!.start, transformed!.end), "wide world");
  });

  it("collapses one coarse edit that crosses several locks onto the first", () => {
    const previous = "alpha BETA gamma DELTA";
    const next = "alpha MID gamma";
    const ranges = transformSlateLockedRangesForTextEdit(previous, next, [
      { id: "first", start: 6, end: 10, label: "BETA" },
      { id: "second", start: 17, end: 22, label: "DELTA" },
    ]);
    assert.equal(ranges.length, 1);
    assert.equal(ranges[0]?.id, "first");
    assert.ok(next.slice(ranges[0]!.start, ranges[0]!.end).includes("MID"));
  });
});
