import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { authorSlateComposer } from "./author.js";

describe("author", () => {
  it("resolves catalog tokens after submit", () => {
    const result = authorSlateComposer("She set {OBJECT} on the table", 0);
    assert.equal(result.kind, "prose");
    if (result.kind !== "prose") return;
    assert.equal(result.prose, "She set a brass key on the table.");
    assert.equal(result.prose.includes("{OBJECT}"), false);
  });

  it("asks instead of guessing when the dump is ambiguous", () => {
    const result = authorSlateComposer("the harbor or the station");
    assert.equal(result.kind, "question");
    if (result.kind !== "question") return;
    assert.deepEqual(result.question.choices, ["the harbor", "the station"]);
  });

  it("asks what an unknown token means", () => {
    const result = authorSlateComposer("He carried {SECRET}");
    assert.equal(result.kind, "question");
    if (result.kind !== "question") return;
    assert.match(result.question.prompt, /\{SECRET\}/);
  });
});
