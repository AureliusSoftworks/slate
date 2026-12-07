import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { projectSlateSectionHierarchy } from "./hierarchy.js";
import type { SlateSectionKind } from "./hierarchy.js";

function row(id: string, kind: SlateSectionKind) {
  return { id, kind, parentSectionId: null as string | null };
}

describe("hierarchy projection", () => {
  it("nests chapters under the open act and scenes under the open chapter", () => {
    const projection = projectSlateSectionHierarchy([
      row("prologue", "scene"),
      row("root-chapter", "chapter"),
      row("root-scene", "scene"),
      row("act-one", "act"),
      row("chapter-one", "chapter"),
      row("scene-one", "scene"),
      row("scene-two", "scene"),
      row("chapter-two", "chapter"),
      row("scene-three", "scene"),
      row("act-two", "act"),
      row("scene-four", "scene"),
      row("chapter-three", "chapter"),
      row("scene-five", "scene"),
    ]);
    assert.equal(projection.changed, true);
    assert.deepEqual(
      projection.rows.map((section) => [section.id, section.parentSectionId]),
      [
        ["prologue", null],
        ["root-chapter", null],
        ["root-scene", "root-chapter"],
        ["act-one", null],
        ["chapter-one", "act-one"],
        ["scene-one", "chapter-one"],
        ["scene-two", "chapter-one"],
        ["chapter-two", "act-one"],
        ["scene-three", "chapter-two"],
        ["act-two", null],
        ["scene-four", "act-two"],
        ["chapter-three", "act-two"],
        ["scene-five", "chapter-three"],
      ],
    );
  });

  it("treats imported material as a root boundary", () => {
    const projection = projectSlateSectionHierarchy([
      row("act", "act"),
      row("chapter", "chapter"),
      row("imported", "imported"),
      row("later-scene", "scene"),
    ]);
    assert.equal(
      projection.rows.find((section) => section.id === "chapter")?.parentSectionId,
      "act",
    );
    assert.equal(
      projection.rows.find((section) => section.id === "imported")?.parentSectionId,
      null,
    );
    assert.equal(
      projection.rows.find((section) => section.id === "later-scene")?.parentSectionId,
      null,
    );
  });

  it("is stable when links are already projected", () => {
    const once = projectSlateSectionHierarchy([
      row("act", "act"),
      row("scene", "scene"),
    ]);
    const twice = projectSlateSectionHierarchy(once.rows);
    assert.equal(twice.changed, false);
    assert.equal(twice.rows[1]?.parentSectionId, "act");
  });
});
