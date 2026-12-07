import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { slateSha256 } from "@slate/shared";
import { openSlateDatabase } from "./db.js";
import { SlateStaleWriteError } from "./errors.js";
import {
  createProject,
  createProposal,
  getProject,
  resolveProposal,
  saveSectionProse,
} from "./store.js";

describe("compare-and-swap rejection", () => {
  it("rejects a stale autosave and keeps the newer prose", () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const saved = saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: 0,
      prose: "The hall kept the first word.",
    });
    assert.equal(saved.revision, 1);
    assert.throws(
      () =>
        saveSectionProse(db, "author-a", project.id, scene.id, {
          expectedRevision: 0,
          prose: "This stale draft must not land.",
        }),
      Slale,
    );
    const reopened = getProject(db, "author-a", project.id);
    const again = reopened.sections.find((section) => section.id === scene.id)!;
    assert.equal(again.prose, "The hall kept the first word.");
    assert.equal(again.revision, 1);
    assert.throws(
      () => getProject(db, "author-b", project.id),
      /not found/i,
    );
  });
});

function Slale(error: unknown): boolean {
  return error instanceof SlateStaleWriteError;
}

describe("source hashing on settled edits", () => {
  it("appends an immutable source and does not rewrite the previous one", () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "import",
      title: "Imported",
      importedText: "Chapter One\n\nSnow.\n\nChapter Two\n\nRain.",
    });
    const first = project.sections[0]!;
    const before = getProject(db, "author-a", project.id).sources.filter(
      (source) => source.sectionId === first.id,
    );
    assert.equal(before.length, 1);
    assert.equal(before[0]?.contentHash, slateSha256(first.prose));
    saveSectionProse(db, "author-a", project.id, first.id, {
      expectedRevision: first.revision,
      prose: "Chapter One\n\nSnow, then silence.",
    });
    const after = getProject(db, "author-a", project.id).sources.filter(
      (source) => source.sectionId === first.id,
    );
    assert.equal(after.length, 2);
    assert.equal(after[0]?.content, before[0]?.content);
    assert.equal(after[0]?.contentHash, before[0]?.contentHash);
    assert.equal(after[1]?.contentHash, slateSha256("Chapter One\n\nSnow, then silence."));
    assert.notEqual(after[0]?.id, after[1]?.id);
  });
});

describe("proposal acceptance", () => {
  it("keeps the manuscript unchanged when a proposal is rejected", () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      sparkTemplate: "Mara finds the key.",
      title: "Key",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const proposal = createProposal(db, "author-a", project.id, {
      sectionId: scene.id,
      action: "draft",
      direction: "Open on the key.",
    });
    assert.equal(proposal.status, "pending");
    assert.notEqual(proposal.proposedText, scene.prose);
    const rejected = resolveProposal(db, "author-a", project.id, proposal.id, "reject");
    const stored = rejected.sections.find((section) => section.id === scene.id)!;
    assert.equal(stored.prose, "");
    assert.equal(stored.revision, 0);
    assert.equal(
      rejected.proposals.find((item) => item.id === proposal.id)?.status,
      "rejected",
    );
  });

  it("accepts a draft only while the section revision is still current", () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      sparkTemplate: "The station closes.",
      title: "Station",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const proposal = createProposal(db, "author-a", project.id, {
      sectionId: scene.id,
      action: "draft",
    });
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: 0,
      prose: "Human sentence.",
    });
    assert.throws(
      () => resolveProposal(db, "author-a", project.id, proposal.id, "accept"),
      (error: unknown) => error instanceof SlateStaleWriteError,
    );
    const current = getProject(db, "author-a", project.id);
    assert.equal(
      current.sections.find((section) => section.id === scene.id)?.prose,
      "Human sentence.",
    );
  });
});
