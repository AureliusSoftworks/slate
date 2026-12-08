import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answerSlateShelfChat } from "./shelfChat.js";

describe("shelf chat", () => {
  const projects = [
    { title: "Proof desk", phase: "draft" },
    { title: "Paper Lamp", phase: "refine" },
  ];
  const commands = [{ name: "rain", body: "Short sentences and wet light." }];

  it("answers from the shelf and stays out of the manuscript", () => {
    const reply = answerSlateShelfChat("What is on the shelf?", projects, commands);
    assert.match(reply, /Proof desk \(draft\)/);
    assert.match(reply, /manuscript/);
    assert.match(reply, /did not call a model/);
  });

  it("runs a workflow command and lists them", () => {
    assert.match(answerSlateShelfChat("/rain", projects, commands), /wet light/);
    assert.match(answerSlateShelfChat("/workflow", projects, commands), /\/rain/);
    assert.match(answerSlateShelfChat("/missing", projects, commands), /No workflow command/);
  });
});