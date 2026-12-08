import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sparkSlateTurn } from "./spark.js";

describe("spark", () => {
  it("offers directions without a manuscript line", () => {
    const turn = sparkSlateTurn({
      title: "Harbor Bell",
      spark: "A bell rings at dusk.",
      message: "I don't know what to write",
    });
    assert.equal(turn.direction, null);
    assert.match(turn.reply, /A\./);
    assert.match(turn.reply, /until you accept/);
  });

  it("holds a chosen direction until the writer accepts it", () => {
    const turn = sparkSlateTurn({
      title: "Harbor Bell",
      spark: "A bell rings at dusk.",
      message: "B",
    });
    assert.match(turn.direction ?? "", /one room/);
    assert.match(turn.reply, /Nothing is on the manuscript/);
  });
});