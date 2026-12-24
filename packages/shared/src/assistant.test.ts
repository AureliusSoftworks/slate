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
    assert.doesNotMatch(reply, /Author or the Proofreader/);
  });

  it("answers what is on the stair from the page without cutting a word", () => {
    const page =
      "The night clerk found the coat on the north stair. It was wet through. In the pocket was a note that says the bell already rang. She looked up at the stairwell ceiling.";
    const reply = followSlatePage({
      sectionTitle: "Opening scene",
      pageText: page,
      selection: "",
      question: "What is on the stair?",
    });
    assert.match(reply, /wet coat/);
    assert.match(reply, /note that says the bell already rang/);
    assert.match(reply, /won't change the manuscript/);
    assert.doesNotMatch(reply, /Author or the Proofreader/);
    assert.doesNotMatch(reply, /She look”/);
    assert.equal(reply.includes("She look") && !reply.includes("She looked"), false);
    const split = followSlatePage({
      sectionTitle: "Opening scene",
      pageText: [
        "The night clerk found the coat on the north stair just after two. It was wet through, though no one had come in from the rain.",
        "A note lay folded in its pocket. The bell already rang.",
      ].join("\n\n"),
      selection: "",
      question: "What is on the stair?",
    });
    assert.match(split, /On the stair: a wet coat and a note that says the bell already rang/);
  });

  it("does not place a coat and note on the stair when they belong elsewhere", () => {
    const page = [
      "The stairwell was empty.",
      "A wet coat hung by the lobby door. A note on the desk says the bell already rang.",
    ].join("\n\n");
    const reply = followSlatePage({
      sectionTitle: "Opening scene",
      pageText: page,
      selection: "",
      question: "What is on the stair?",
    });
    assert.doesNotMatch(reply, /On the stair: a wet coat/);
    assert.match(reply, /won't change the manuscript/);
  });
});
