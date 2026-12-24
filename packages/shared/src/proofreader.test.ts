import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseSlateProofDefault,
  proofreadSlateSelection,
  slateInputSuggestion,
  slateProofChangeIsCosmetic,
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

  it("treats the optional comma before though as cosmetic", () => {
    const from =
      "The night clerk found the coat on the north stair just after two, dripping onto the landing though no one had come in from the rain.";
    const to =
      "The night clerk found the coat on the north stair just after two, dripping onto the landing, though no one had come in from the rain.";
    assert.equal(slateProofChangeIsCosmetic(from, to), true);
    assert.equal(slateProofChangeIsCosmetic("She lost teh key", "She lost the key"), false);
    assert.equal(slateProofChangeIsCosmetic(from, from), false);
    assert.equal(slateProofChangeIsCosmetic("the night clerk waited.", "The night clerk waited."), false);
    assert.equal(slateProofChangeIsCosmetic("She left a cafe.", "She left a café."), false);
  });

  it("suggests a fix for a text field and reads custom.toml", () => {
    assert.equal(slateInputSuggestion("teh"), "the");
    assert.equal(parseSlateProofDefault('[proofreader]\ndefault = "project"\n'), "project");
    assert.equal(parseSlateProofDefault(""), "ask");
  });
});
