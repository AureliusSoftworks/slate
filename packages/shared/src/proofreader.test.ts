import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseSlateProofDefault,
  proofreadSlateSelection,
  slateInputSuggestion,
} from "./proofreader.js";

describe("proofreader", () => {
  it("uses a bracketed recommender edit for a short selection", () => {
    const result = proofreadSlateSelection("She lost teh key");
    assert.equal(result.lane, "recommender");
    if (result.lane !== "recommender") return;
    assert.equal(result.bracket, "[teh] → [the]");
  });

  it("sends a long selection to the proofreader", () => {
    const selection = `${"word ".repeat(30)}teh end of the lane`;
    assert.ok(selection.length > 80);
    const result = proofreadSlateSelection(selection);
    assert.equal(result.lane, "proofreader");
    if (result.lane !== "proofreader") return;
    assert.match(result.to, /\bthe end of the lane/);
    assert.equal(result.to.includes("teh"), false);
  });

  it("suggests a fix for a text field and reads custom.toml", () => {
    assert.equal(slateInputSuggestion("teh"), "the");
    assert.equal(parseSlateProofDefault('[proofreader]\ndefault = "project"\n'), "project");
    assert.equal(parseSlateProofDefault(""), "ask");
  });
});
