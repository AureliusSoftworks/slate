import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { projectSlateContractMap, slateFileDataBlock } from "./contracts.js";

describe("narrative contracts", () => {
  it("links chunks that share a word and keeps a live order", () => {
    const map = projectSlateContractMap({
      prose: "Nigel entered the orchard.\n\nThe orchard kept Nigel's secret.",
      facts: [{ key: "Secret murderer", value: "Nigel Simmons" }],
      files: [],
    });
    assert.equal(map.chunks.length, 2);
    assert.ok(map.links.some((link) => link.reason === "follows"));
    assert.ok(map.links.some((link) => link.reason === "nigel" || link.reason === "orchard"));
    assert.ok(map.keywords.includes("orchard"));
  });

  it("changes the data block when the file changes", () => {
    const first = slateFileDataBlock("notes.txt", "Jim likes pistachio.");
    const second = slateFileDataBlock("notes.txt", "Jim likes lemon.");
    assert.notEqual(first.contentHash, second.contentHash);
    assert.equal(second.dataBlock, "Jim likes lemon.");
  });
});