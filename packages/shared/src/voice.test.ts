import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SLATE_VOICE_VECTOR_STORE, shapeSlateAuthorVoice, slateVoiceKeepsToken } from "./voice.js";

describe("voice", () => {
  it("does not claim a vector store", () => {
    assert.equal(SLATE_VOICE_VECTOR_STORE, false);
  });

  it("matches the writer's ending and says the reading is local", () => {
    const shaped = shapeSlateAuthorVoice("She set the lamp down.", [
      { projectId: "a", text: "Rain on the glass!" },
      { projectId: "b", text: "Leave the door!" },
    ], true);
    assert.equal(shaped.prose, "She set the lamp down!");
    assert.match(shaped.note, /no vector store/i);
    assert.match(shaped.note, /2 projects/);
  });

  it("leaves prose alone when voice is off", () => {
    const shaped = shapeSlateAuthorVoice("She set the lamp down.", [], false);
    assert.equal(shaped.prose, "She set the lamp down.");
    assert.equal(shaped.note, "Voice is off.");
  });

  it("keeps a token the writer repeats in other projects", () => {
    const samples = [
      { projectId: "a", text: "teh key on the table" },
      { projectId: "b", text: "teh lamp by the door" },
    ];
    assert.equal(slateVoiceKeepsToken("teh", samples, true), true);
    assert.equal(slateVoiceKeepsToken("teh", samples, false), false);
  });
});