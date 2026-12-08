import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { followSlatePage, interpretSlateAssistant } from "./assistant.js";

describe("assistant", () => {
  it("stores the previous line when the writer says save that to memory", () => {
    const intent = interpretSlateAssistant("Save that to memory", "Keep the harbor cold.");
    assert.equal(intent.kind, "memory");
    if (intent.kind !== "memory") return;
    assert.equal(intent.rule, "Keep the harbor cold.");
  });

  it("asks for keys without standing in the page, and follows a selection", () => {
    assert.equal(interpretSlateAssistant("Please set an API key", "").kind, "keys");
    assert.equal(interpretSlateAssistant("Ask the proofreader", "").kind, "ask-proofreader");
    const reply = followSlatePage({
      sectionTitle: "Opening scene",
      pageText: "She lost the key.",
      selection: "the key",
    });
    assert.match(reply, /the key/);
    assert.match(reply, /won't change the manuscript/);
  });
});
