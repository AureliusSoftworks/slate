import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { documentFromProse, hashSlateSectionDocument } from "./document.js";
import { slateSha256 } from "./hash.js";

describe("source hashing", () => {
  it("matches the SHA-256 vector for abc", () => {
    assert.equal(
      slateSha256("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("hashes prose and the rich document separately", () => {
    const document = documentFromProse("Snow fell.\n\nMara waited.", null, "sec");
    const hashes = hashSlateSectionDocument(document);
    assert.equal(hashes.prose, "Snow fell.\n\nMara waited.");
    assert.equal(hashes.proseHash, slateSha256(hashes.prose));
    assert.notEqual(hashes.documentHash, hashes.proseHash);
  });

  it("keeps the prose hash when only block ids change around the same text", () => {
    const first = documentFromProse("Same line.", null, "a");
    const second = documentFromProse("Same line.", null, "b");
    const left = hashSlateSectionDocument(first);
    const right = hashSlateSectionDocument(second);
    assert.equal(left.proseHash, right.proseHash);
    assert.notEqual(left.documentHash, right.documentHash);
  });
});
