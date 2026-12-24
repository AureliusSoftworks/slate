import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  documentFromProse,
  hashSlateSectionDocument,
  projectSlateSectionHierarchy,
  proposePremise,
  proposeSpine,
  resolveSlateSpark,
  slateSha256,
  splitSlateImportedManuscript,
  transformSlateLockedRangesForTextEdit,
  workingTitleFromSpark,
  authorSlateComposer,
  shapeSlateAuthorVoice,
  answerSlateShelfChat,
  sparkSlateTurn,
  followSlatePage,
  SLATE_VOICE_LOCAL_NOTE,
  SLATE_VOICE_SAMPLE_LIMIT,
  SLATE_VOICE_VECTOR_STORE,
  projectSlateContractMap,
  slateFileDataBlock,
  interpretSlateAssistant,
  assertSlateProviderAccess,
  SLATE_AUTHOR_MODELS,
  SLATE_PROVIDER_SECRET_MIN_LENGTH,
  SLATE_RECOMMENDER_MAX_CHARACTERS,
  proofreadSlateSelection,
  slateProofChangeIsCosmetic,
  composeDeterministicDraft,
  composeDeterministicRevision,
  redactSlateSecrets,
  type SlateAuthorResult,
  type SlateContractFact,
  type SlateContractFile,
  type SlateContractMap,
  type SlateVoiceSample,
  type SlateWorkflowCommand,
  type SlateProofPermission,
  type SlateProofreading,
  type SlateDirectionScope,
  type SlateModelProvider,
  type SlateProviderAccess,
  type SlateProviderAccessMode,
  type SlateLockedRange,
  type SlateRevisionAction,
  type SlateSectionDocumentV1,
  type SlateSectionKind,
} from "@slate/shared";
import { callSlateAuthorModel } from "./authorModel.js";
import { callSlateProofreaderModel } from "./proofreaderModel.js";
import { SlateHttpError, SlateNotFoundError, SlateStaleWriteError } from "./errors.js";

export type SlatePhase = "shape" | "draft" | "refine";
export type SlateProseMode = "offline" | "auto" | "online";
export type SlateSourceLane = "spark" | "import";

const SCOPES = new Set<SlateDirectionScope>(["beat", "passage", "scene"]);
const ACTIONS = new Set<SlateRevisionAction>([
  "deepen",
  "condense",
  "rewrite",
  "reframe",
  "cut",
  "direct",
]);

interface SectionRow {
  id: string;
  owner_id: string;
  project_id: string;
  parent_section_id: string | null;
  kind: SlateSectionKind;
  ordinal: number;
  title: string;
  summary: string;
  direction: string;
  status: string;
  locked: number;
  locked_ranges_json: string;
  revision: number;
  document_json: string;
  document_hash: string;
  prose: string;
  prose_hash: string;
  created_at: string;
  updated_at: string;
}

export interface SlateSectionRecord {
  id: string;
  parentSectionId: string | null;
  kind: SlateSectionKind;
  ordinal: number;
  title: string;
  summary: string;
  direction: string;
  status: string;
  locked: boolean;
  lockedRanges: SlateLockedRange[];
  revision: number;
  document: SlateSectionDocumentV1;
  documentHash: string;
  prose: string;
  proseHash: string;
}

export interface SlateProposalRecord {
  id: string;
  sectionId: string;
  action: string;
  direction: string;
  scope: SlateDirectionScope;
  originalText: string;
  proposedText: string;
  status: "pending" | "accepted" | "rejected";
  baseRevision: number;
  provider: string;
  model: string;
  contentHash: string;
  targetArtifact: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface SlateSourceRecord {
  id: string;
  sectionId: string;
  sourceRevision: number;
  content: string;
  contentHash: string;
  authority: "human" | "ai" | "procedural";
  kind: string;
  createdAt: string;
}

export interface SlateProjectRecord {
  id: string;
  seriesId: string;
  title: string;
  titleOrigin: "writer" | "spark" | "material";
  sourceLane: SlateSourceLane;
  sparkTemplate: string;
  sparkResolved: string;
  premise: string;
  phase: SlatePhase;
  proseMode: SlateProseMode;
  directionScope: SlateDirectionScope;
  planApproved: boolean;
  createdAt: string;
  updatedAt: string;
  sections: SlateSectionRecord[];
  proposals: SlateProposalRecord[];
  sources: SlateSourceRecord[];
  characters: Array<{ id: string; name: string; role: string }>;
  threads: Array<{ id: string; label: string; status: string }>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseRanges(json: string): SlateLockedRange[] {
  const value = JSON.parse(json) as SlateLockedRange[];
  return Array.isArray(value) ? value : [];
}

function sectionFromRow(row: SectionRow): SlateSectionRecord {
  return {
    id: row.id,
    parentSectionId: row.parent_section_id,
    kind: row.kind,
    ordinal: row.ordinal,
    title: row.title,
    summary: row.summary,
    direction: row.direction,
    status: row.status,
    locked: row.locked === 1,
    lockedRanges: parseRanges(row.locked_ranges_json),
    revision: row.revision,
    document: JSON.parse(row.document_json) as SlateSectionDocumentV1,
    documentHash: row.document_hash,
    prose: row.prose,
    proseHash: row.prose_hash,
  };
}

function requireScope(value: unknown): SlateDirectionScope {
  if (typeof value === "string" && SCOPES.has(value as SlateDirectionScope)) {
    return value as SlateDirectionScope;
  }
  return "passage";
}

function listSectionRows(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
): SectionRow[] {
  return db
    .prepare(
      `SELECT * FROM sections
        WHERE owner_id = ? AND project_id = ?
        ORDER BY ordinal ASC`,
    )
    .all(ownerId, projectId) as unknown as SectionRow[];
}

/**
 * Recomputes parent links from stable order and writes only the rows that
 * changed. Older flat records pick up the hierarchy when a project reopens.
 */
export function backfillSectionHierarchy(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
): void {
  const original = listSectionRows(db, ownerId, projectId);
  const projection = projectSlateSectionHierarchy(
    original.map((row) => ({
      ...row,
      parentSectionId: row.parent_section_id,
    })),
  );
  if (!projection.changed) return;
  const update = db.prepare(
    `UPDATE sections SET parent_section_id = ?
      WHERE id = ? AND owner_id = ? AND project_id = ?`,
  );
  db.exec("BEGIN");
  try {
    projection.rows.forEach((row, index) => {
      if (row.parentSectionId === original[index]!.parent_section_id) return;
      const result = update.run(row.parentSectionId, row.id, ownerId, projectId);
      if (result.changes !== 1) {
        throw new Error("Section hierarchy changed during persistence.");
      }
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function insertSection(
  db: DatabaseSync,
  input: {
    ownerId: string;
    projectId: string;
    kind: SlateSectionKind;
    ordinal: number;
    title: string;
    summary: string;
    prose: string;
    status: string;
  },
): void {
  const id = randomUUID();
  const stamp = nowIso();
  const document = documentFromProse(input.prose, null, id);
  const hashes = hashSlateSectionDocument(document);
  db.prepare(
    `INSERT INTO sections (
      id, owner_id, project_id, parent_section_id, kind, ordinal, title, summary,
      direction, status, locked, locked_ranges_json, revision, document_json,
      document_hash, prose, prose_hash, created_at, updated_at
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, '', ?, 0, '[]', 0, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.ownerId,
    input.projectId,
    input.kind,
    input.ordinal,
    input.title,
    input.summary,
    input.status,
    JSON.stringify(document),
    hashes.documentHash,
    hashes.prose,
    hashes.proseHash,
    stamp,
    stamp,
  );
  if (hashes.prose.length > 0) {
    recordSource(db, {
      ownerId: input.ownerId,
      projectId: input.projectId,
      sectionId: id,
      sourceRevision: 0,
      content: hashes.prose,
      authority: "human",
      kind: input.kind === "imported" ? "import" : "plan",
    });
  }
}

function recordSource(
  db: DatabaseSync,
  input: {
    ownerId: string;
    projectId: string;
    sectionId: string;
    sourceRevision: number;
    content: string;
    authority: "human" | "ai" | "procedural";
    kind: string;
  },
): SlateSourceRecord {
  const id = randomUUID();
  const createdAt = nowIso();
  const contentHash = slateSha256(input.content);
  db.prepare(
    `INSERT INTO sources (
      id, owner_id, project_id, section_id, source_revision, content,
      content_hash, authority, kind, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.ownerId,
    input.projectId,
    input.sectionId,
    input.sourceRevision,
    input.content,
    contentHash,
    input.authority,
    input.kind,
    createdAt,
  );
  return {
    id,
    sectionId: input.sectionId,
    sourceRevision: input.sourceRevision,
    content: input.content,
    contentHash,
    authority: input.authority,
    kind: input.kind,
    createdAt,
  };
}

function touchProject(db: DatabaseSync, ownerId: string, projectId: string): void {
  db.prepare(
    `UPDATE projects SET updated_at = ? WHERE id = ? AND owner_id = ?`,
  ).run(nowIso(), projectId, ownerId);
}

function readProjectRow(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
): Record<string, unknown> {
  const row = db
    .prepare(`SELECT * FROM projects WHERE id = ? AND owner_id = ?`)
    .get(projectId, ownerId) as Record<string, unknown> | undefined;
  if (!row) throw new SlateNotFoundError("Project not found.");
  return row;
}

function mapProposal(row: Record<string, unknown>): SlateProposalRecord {
  return {
    id: String(row.id),
    sectionId: String(row.section_id),
    action: String(row.action),
    direction: String(row.direction),
    scope: requireScope(row.scope),
    originalText: String(row.original_text),
    proposedText: String(row.proposed_text),
    status: String(row.status) as SlateProposalRecord["status"],
    baseRevision: Number(row.base_revision),
    provider: String(row.provider),
    model: String(row.model),
    contentHash: String(row.content_hash),
    targetArtifact: String(row.target_artifact),
    createdAt: String(row.created_at),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
  };
}

/** Loads one owner's project. Another owner id cannot read it. */
export function getProject(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
): SlateProjectRecord {
  backfillSectionHierarchy(db, ownerId, projectId);
  const row = readProjectRow(db, ownerId, projectId);
  const sections = listSectionRows(db, ownerId, projectId).map(sectionFromRow);
  const proposals = (
    db
      .prepare(
        `SELECT * FROM proposals WHERE owner_id = ? AND project_id = ?
          ORDER BY created_at ASC`,
      )
      .all(ownerId, projectId) as unknown as Record<string, unknown>[]
  ).map(mapProposal);
  const sources = (
    db
      .prepare(
        `SELECT * FROM sources WHERE owner_id = ? AND project_id = ?
          ORDER BY created_at ASC`,
      )
      .all(ownerId, projectId) as unknown as Record<string, unknown>[]
  ).map((source) => ({
    id: String(source.id),
    sectionId: String(source.section_id),
    sourceRevision: Number(source.source_revision),
    content: String(source.content),
    contentHash: String(source.content_hash),
    authority: String(source.authority) as SlateSourceRecord["authority"],
    kind: String(source.kind),
    createdAt: String(source.created_at),
  }));
  const characters = (
    db
      .prepare(
        `SELECT id, name, role FROM characters
          WHERE owner_id = ? AND project_id = ? ORDER BY created_at ASC`,
      )
      .all(ownerId, projectId) as unknown as Array<{
      id: string;
      name: string;
      role: string;
    }>
  );
  const threads = (
    db
      .prepare(
        `SELECT id, label, status FROM threads
          WHERE owner_id = ? AND project_id = ? ORDER BY created_at ASC`,
      )
      .all(ownerId, projectId) as unknown as Array<{
      id: string;
      label: string;
      status: string;
    }>
  );
  return {
    id: String(row.id),
    seriesId: String(row.series_id),
    title: String(row.title),
    titleOrigin: String(row.title_origin) as SlateProjectRecord["titleOrigin"],
    sourceLane: String(row.source_lane) as SlateSourceLane,
    sparkTemplate: String(row.spark_template),
    sparkResolved: String(row.spark_resolved),
    premise: String(row.premise),
    phase: String(row.phase) as SlatePhase,
    proseMode: String(row.prose_mode) as SlateProseMode,
    directionScope: requireScope(row.direction_scope),
    planApproved: Number(row.plan_approved) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    sections,
    proposals,
    sources,
    characters,
    threads,
  };
}

export function listProjects(
  db: DatabaseSync,
  ownerId: string,
): Array<{ id: string; title: string; phase: string; updatedAt: string }> {
  return db
    .prepare(
      `SELECT id, title, phase, updated_at AS updatedAt
         FROM projects WHERE owner_id = ?
         ORDER BY updated_at DESC`,
    )
    .all(ownerId) as unknown as Array<{
    id: string;
    title: string;
    phase: string;
    updatedAt: string;
  }>;
}

export function createProject(
  db: DatabaseSync,
  ownerId: string,
  input: {
    lane: SlateSourceLane;
    title?: string;
    sparkTemplate?: string;
    wildcardRoll?: number;
    importedText?: string;
    proseMode?: SlateProseMode;
  },
): SlateProjectRecord {
  const lane = input.lane === "import" ? "import" : "spark";
  const stamp = nowIso();
  const seriesId = randomUUID();
  const projectId = randomUUID();
  const spark = resolveSlateSpark(input.sparkTemplate ?? "", input.wildcardRoll ?? 0);
  const imported = input.importedText ?? "";
  if (lane === "import" && spark.template.trim().length > 0) {
    throw new SlateHttpError(
      400,
      "blended_source",
      "Import replaces the spark. Send only one source lane.",
    );
  }
  const writerTitle = input.title?.trim() ?? "";
  const title =
    writerTitle ||
    (lane === "import"
      ? workingTitleFromSpark(imported) || "Imported story"
      : workingTitleFromSpark(spark.resolved));
  const titleOrigin = writerTitle
    ? "writer"
    : lane === "import"
      ? "material"
      : "spark";
  const premise = lane === "spark" ? proposePremise(spark.resolved) : "";
  db.prepare(
    `INSERT INTO series (id, owner_id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(seriesId, ownerId, title, stamp, stamp);
  db.prepare(
    `INSERT INTO projects (
      id, owner_id, series_id, title, title_origin, source_lane, spark_template,
      spark_resolved, premise, phase, prose_mode, direction_scope, plan_approved,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'shape', ?, 'scene', 0, ?, ?)`,
  ).run(
    projectId,
    ownerId,
    seriesId,
    title,
    titleOrigin,
    lane,
    lane === "spark" ? spark.template : "",
    lane === "spark" ? spark.resolved : "",
    premise,
    input.proseMode ?? "offline",
    stamp,
    stamp,
  );
  if (lane === "import") {
    const pieces = splitSlateImportedManuscript(imported);
    pieces.forEach((piece, index) => {
      insertSection(db, {
        ownerId,
        projectId,
        kind: "imported",
        ordinal: index,
        title: piece.title,
        summary: "",
        prose: piece.prose,
        status: "imported",
      });
    });
  } else {
    proposeSpine(spark.resolved).forEach((item, index) => {
      insertSection(db, {
        ownerId,
        projectId,
        kind: item.kind,
        ordinal: index,
        title: item.title,
        summary: item.summary,
        prose: "",
        status: "planned",
      });
    });
  }
  backfillSectionHierarchy(db, ownerId, projectId);
  return getProject(db, ownerId, projectId);
}

export function updateShape(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  input: {
    premise?: string;
    title?: string;
    sections?: Array<{
      id: string;
      title?: string;
      summary?: string;
      locked?: boolean;
      ordinal?: number;
    }>;
    approvePlan?: boolean;
  },
): SlateProjectRecord {
  readProjectRow(db, ownerId, projectId);
  if (typeof input.premise === "string") {
    db.prepare(
      `UPDATE projects SET premise = ? WHERE id = ? AND owner_id = ?`,
    ).run(input.premise, projectId, ownerId);
  }
  if (typeof input.title === "string" && input.title.trim()) {
    db.prepare(
      `UPDATE projects SET title = ?, title_origin = 'writer'
        WHERE id = ? AND owner_id = ?`,
    ).run(input.title.trim(), projectId, ownerId);
  }
  if (input.sections) {
    const update = db.prepare(
      `UPDATE sections
          SET title = ?, summary = ?, locked = ?, ordinal = ?
        WHERE id = ? AND owner_id = ? AND project_id = ?`,
    );
    for (const section of input.sections) {
      const current = db
        .prepare(
          `SELECT title, summary, locked, ordinal FROM sections
            WHERE id = ? AND owner_id = ? AND project_id = ?`,
        )
        .get(section.id, ownerId, projectId) as
        | { title: string; summary: string; locked: number; ordinal: number }
        | undefined;
      if (!current) throw new SlateNotFoundError("Section not found.");
      update.run(
        section.title ?? current.title,
        section.summary ?? current.summary,
        section.locked === undefined ? current.locked : section.locked ? 1 : 0,
        section.ordinal ?? current.ordinal,
        section.id,
        ownerId,
        projectId,
      );
    }
  }
  if (input.approvePlan) {
    db.prepare(
      `UPDATE projects SET plan_approved = 1, phase = 'draft'
        WHERE id = ? AND owner_id = ?`,
    ).run(projectId, ownerId);
  }
  touchProject(db, ownerId, projectId);
  return getProject(db, ownerId, projectId);
}

function sectionRow(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  sectionId: string,
): SectionRow {
  const row = db
    .prepare(
      `SELECT * FROM sections
        WHERE id = ? AND owner_id = ? AND project_id = ?`,
    )
    .get(sectionId, ownerId, projectId) as unknown as SectionRow | undefined;
  if (!row) throw new SlateNotFoundError("Section not found.");
  return row;
}

/**
 * Compare-and-swap save. A stale expected revision fails and leaves the
 * stored prose, hashes, and locks untouched.
 */
export function saveSectionProse(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  sectionId: string,
  input: {
    expectedRevision: number;
    prose: string;
    lockedRanges?: SlateLockedRange[];
    recordVoice?: boolean;
  },
): SlateSectionRecord {
  const current = sectionRow(db, ownerId, projectId, sectionId);
  assertTextOmitsProviderSecrets(db, ownerId, input.prose, "manuscript");
  if (current.revision !== input.expectedRevision) {
    throw new SlateStaleWriteError(current.revision);
  }
  const previousRanges = parseRanges(current.locked_ranges_json);
  const nextRanges =
    input.lockedRanges ??
    transformSlateLockedRangesForTextEdit(
      current.prose,
      input.prose,
      previousRanges,
    );
  const document = documentFromProse(
    input.prose,
    JSON.parse(current.document_json) as SlateSectionDocumentV1,
    sectionId,
  );
  const hashes = hashSlateSectionDocument(document);
  const stamp = nowIso();
  const nextRevision = current.revision + 1;
  const result = db
    .prepare(
      `UPDATE sections
          SET prose = ?, prose_hash = ?, document_json = ?, document_hash = ?,
              locked_ranges_json = ?, revision = ?, updated_at = ?,
              status = CASE WHEN status = 'planned' AND length(?) > 0 THEN 'drafted' ELSE status END
        WHERE id = ? AND owner_id = ? AND project_id = ? AND revision = ?`,
    )
    .run(
      hashes.prose,
      hashes.proseHash,
      JSON.stringify(document),
      hashes.documentHash,
      JSON.stringify(nextRanges),
      nextRevision,
      stamp,
      hashes.prose,
      sectionId,
      ownerId,
      projectId,
      input.expectedRevision,
    );
  if (result.changes !== 1) throw new SlateStaleWriteError(current.revision);
  if (hashes.proseHash !== current.prose_hash) {
    recordSource(db, {
      ownerId,
      projectId,
      sectionId,
      sourceRevision: nextRevision,
      content: hashes.prose,
      authority: "human",
      kind: "edit",
    });
  }
  touchProject(db, ownerId, projectId);
  if (input.recordVoice && hashes.prose !== current.prose) {
    rememberVoiceSample(db, ownerId, projectId, "canvas", hashes.prose);
  }
  return sectionFromRow(sectionRow(db, ownerId, projectId, sectionId));
}

function assertWritableSection(row: SectionRow): void {
  if (row.locked === 1) {
    throw new SlateHttpErrorLocked();
  }
}

class SlateHttpErrorLocked extends Error {
  readonly status = 409;
  readonly code = "locked";
  readonly details = {};
  constructor() {
    super("This section is locked. Generation will not overwrite it.");
  }
}

export function createProposal(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  input: {
    sectionId: string;
    action: SlateRevisionAction | "draft";
    direction?: string;
    scope?: SlateDirectionScope;
    /** Author model draft. When set, the deterministic composer is not used. */
    authored?: {
      proposedText: string;
      provider: SlateModelProvider;
      model: string;
    };
  },
): SlateProposalRecord {
  const project = readProjectRow(db, ownerId, projectId);
  const section = sectionRow(db, ownerId, projectId, input.sectionId);
  assertTextOmitsProviderSecrets(db, ownerId, input.direction ?? "", "composer");
  assertWritableSection(section);
  const pending = db
    .prepare(
      `SELECT id FROM proposals
        WHERE owner_id = ? AND section_id = ? AND status = 'pending'`,
    )
    .get(ownerId, section.id);
  if (pending) {
    throw new SlateNotFoundError("Resolve the open proposal before another one.");
  }
  const scope = input.scope ?? requireScope(project.direction_scope);
  const direction = input.direction?.trim() ?? section.direction;
  const composed = input.authored
    ? {
        proposedText: input.authored.proposedText,
        provider: input.authored.provider,
        model: input.authored.model,
        contentHash: slateSha256(input.authored.proposedText),
      }
    : input.action === "draft"
      ? composeDeterministicDraft({
          title: section.title,
          summary: section.summary,
          premise: String(project.premise),
          direction,
          scope,
        })
      : composeDeterministicRevision({
          action: requireAction(input.action),
          originalText: section.prose,
          direction,
          scope,
        });
  assertTextOmitsProviderSecrets(db, ownerId, composed.proposedText, "proposal");
  const id = randomUUID();
  const stamp = nowIso();
  db.prepare(
    `INSERT INTO proposals (
      id, owner_id, project_id, section_id, action, direction, scope,
      original_text, proposed_text, status, base_revision, provider, model,
      content_hash, target_artifact, created_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    id,
    ownerId,
    projectId,
    section.id,
    input.action,
    direction,
    scope,
    section.prose,
    composed.proposedText,
    section.revision,
    composed.provider,
    composed.model,
    composed.contentHash,
    section.id,
    stamp,
  );
  return mapProposal(
    db.prepare(`SELECT * FROM proposals WHERE id = ?`).get(id) as Record<
      string,
      unknown
    >,
  );
}

function requireAction(value: string): SlateRevisionAction {
  if (ACTIONS.has(value as SlateRevisionAction)) return value as SlateRevisionAction;
  throw new SlateNotFoundError("Unknown revision action.");
}

export function resolveProposal(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  proposalId: string,
  decision: "accept" | "reject",
): SlateProjectRecord {
  const proposal = db
    .prepare(
      `SELECT * FROM proposals WHERE id = ? AND owner_id = ? AND project_id = ?`,
    )
    .get(proposalId, ownerId, projectId) as Record<string, unknown> | undefined;
  if (!proposal) throw new SlateNotFoundError("Proposal not found.");
  if (String(proposal.status) !== "pending") {
    return getProject(db, ownerId, projectId);
  }
  const section = sectionRow(db, ownerId, projectId, String(proposal.section_id));
  const stamp = nowIso();
  if (decision === "reject") {
    db.prepare(
      `UPDATE proposals SET status = 'rejected', resolved_at = ?
        WHERE id = ? AND owner_id = ? AND status = 'pending'`,
    ).run(stamp, proposalId, ownerId);
    return getProject(db, ownerId, projectId);
  }
  if (section.revision !== Number(proposal.base_revision)) {
    throw new SlateStaleWriteError(section.revision);
  }
  const proposed = manuscriptAfterAccept(section.prose, proposal);
  const ranges = transformSlateLockedRangesForTextEdit(
    section.prose,
    proposed,
    parseRanges(section.locked_ranges_json),
  );
  const document = documentFromProse(
    proposed,
    JSON.parse(section.document_json) as SlateSectionDocumentV1,
    section.id,
  );
  const hashes = hashSlateSectionDocument(document);
  const nextRevision = section.revision + 1;
  const saved = db
    .prepare(
      `UPDATE sections
          SET prose = ?, prose_hash = ?, document_json = ?, document_hash = ?,
              locked_ranges_json = ?, revision = ?, status = 'drafted', updated_at = ?
        WHERE id = ? AND owner_id = ? AND revision = ?`,
    )
    .run(
      hashes.prose,
      hashes.proseHash,
      JSON.stringify(document),
      hashes.documentHash,
      JSON.stringify(ranges),
      nextRevision,
      stamp,
      section.id,
      ownerId,
      section.revision,
    );
  if (saved.changes !== 1) throw new SlateStaleWriteError(section.revision);
  db.prepare(
    `UPDATE proposals SET status = 'accepted', resolved_at = ?
      WHERE id = ? AND owner_id = ?`,
  ).run(stamp, proposalId, ownerId);
  recordSource(db, {
    ownerId,
    projectId,
    sectionId: section.id,
    sourceRevision: nextRevision,
    content: hashes.prose,
    authority: "human",
    kind: "accepted-proposal",
  });
  db.prepare(
    `UPDATE projects SET phase = 'refine' WHERE id = ? AND owner_id = ? AND phase = 'draft'`,
  ).run(projectId, ownerId);
  touchProject(db, ownerId, projectId);
  return getProject(db, ownerId, projectId);
}

export function addCharacter(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  input: { name: string; role?: string },
): void {
  readProjectRow(db, ownerId, projectId);
  db.prepare(
    `INSERT INTO characters (id, owner_id, project_id, name, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(randomUUID(), ownerId, projectId, input.name.trim(), input.role?.trim() ?? "", nowIso());
}

export function addThread(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  label: string,
): void {
  readProjectRow(db, ownerId, projectId);
  db.prepare(
    `INSERT INTO threads (id, owner_id, project_id, label, status, created_at)
     VALUES (?, ?, ?, ?, 'unresolved', ?)`,
  ).run(randomUUID(), ownerId, projectId, label.trim(), nowIso());
}

const PROVIDER_MODES = new Set<SlateProviderAccessMode>(["api_key", "subscription"]);

/** One in-flight Author call per section, so a second submit cannot pay for a discarded draft. */
const authorCallsInFlight = new Set<string>();

/** One in-flight Proofreader call per section, so a second check cannot pay for a discarded read. */
const proofreaderCallsInFlight = new Set<string>();

function storedProviderSecrets(db: DatabaseSync, ownerId: string): string[] {
  const rows = db
    .prepare(`SELECT secret FROM provider_secrets WHERE owner_id = ?`)
    .all(ownerId) as Array<{ secret: string }>;
  return rows.map((row) => row.secret);
}

function assertTextOmitsProviderSecrets(
  db: DatabaseSync,
  ownerId: string,
  text: string,
  surface: string,
): void {
  const leaked = storedProviderSecrets(db, ownerId).find(
    (secret) => secret.length > 0 && text.includes(secret),
  );
  if (leaked) {
    throw new SlateHttpError(
      400,
      "secret_in_manuscript",
      `A stored provider secret cannot be written into the ${surface}.`,
    );
  }
}

/** Status only. The stored key and subscription session are not returned. */
export function listProviderAccess(db: DatabaseSync, ownerId: string): SlateProviderAccess[] {
  const rows = db
    .prepare(`SELECT provider, mode FROM provider_secrets WHERE owner_id = ?`)
    .all(ownerId) as Array<{ provider: string; mode: string }>;
  return (["openai", "anthropic"] as const).map((provider) => ({
    provider,
    apiKeyConfigured: rows.some((row) => row.provider === provider && row.mode === "api_key"),
    subscriptionSignedIn: rows.some(
      (row) => row.provider === provider && row.mode === "subscription",
    ),
  }));
}

export function saveProviderSecret(
  db: DatabaseSync,
  ownerId: string,
  provider: SlateModelProvider,
  mode: SlateProviderAccessMode,
  secret: string,
): SlateProviderAccess[] {
  if (mode === "subscription") {
    throw new SlateHttpError(
      400,
      "subscription_paste_rejected",
      "Subscription sign-in does not accept a pasted token. Use Sign in.",
    );
  }
  const trimmed = secret.trim();
  if (!PROVIDER_MODES.has(mode) || trimmed.length < SLATE_PROVIDER_SECRET_MIN_LENGTH) {
    throw new SlateHttpError(400, "invalid_secret", "That credential is too short to store.");
  }
  db.prepare(
    `INSERT INTO provider_secrets (owner_id, provider, mode, secret, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, provider, mode) DO UPDATE SET secret = excluded.secret, updated_at = excluded.updated_at`,
  ).run(ownerId, provider, mode, trimmed, nowIso());
  return listProviderAccess(db, ownerId);
}

/** Records that a real provider login finished. The value is not a pasted token. */
export function recordExternalSubscription(
  db: DatabaseSync,
  ownerId: string,
  provider: SlateModelProvider,
): SlateProviderAccess[] {
  db.prepare(
    `INSERT INTO provider_secrets (owner_id, provider, mode, secret, updated_at)
     VALUES (?, ?, 'subscription', 'external-subscription', ?)
     ON CONFLICT(owner_id, provider, mode) DO UPDATE SET secret = excluded.secret, updated_at = excluded.updated_at`,
  ).run(ownerId, provider, nowIso());
  return listProviderAccess(db, ownerId);
}

export function clearProviderSecret(
  db: DatabaseSync,
  ownerId: string,
  provider: SlateModelProvider,
  mode: SlateProviderAccessMode,
): SlateProviderAccess[] {
  db.prepare(
    `DELETE FROM provider_secrets WHERE owner_id = ? AND provider = ? AND mode = ?`,
  ).run(ownerId, provider, mode);
  return listProviderAccess(db, ownerId);
}

/**
 * Composer submit for the Author.
 * A stored API key calls that provider once. The draft is a proposal until accept.
 * No key fails in the open and does not invent prose. Questions stay local.
 */
export async function authorFromComposer(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  input: { sectionId: string; composer: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ result: SlateAuthorResult; project: SlateProjectRecord }> {
  const credential = readAuthorApiKey(db, ownerId);
  if (!credential) {
    const signedIn = listProviderAccess(db, ownerId).some((item) => item.subscriptionSignedIn);
    throw new SlateHttpError(
      403,
      "provider_access_required",
      signedIn
        ? "The Author needs a stored API key. Open Settings, then Provider access, then the API key field. Subscription sign-in does not call a model. No draft was written."
        : "Open Settings, then Provider access, then the API key field, before the Author can write. No model was called.",
    );
  }
  assertTextOmitsProviderSecrets(db, ownerId, input.composer, "composer");
  const section = sectionRow(db, ownerId, projectId, input.sectionId);
  assertWritableSection(section);
  const pending = db
    .prepare(
      `SELECT id FROM proposals
        WHERE owner_id = ? AND section_id = ? AND status = 'pending'`,
    )
    .get(ownerId, section.id);
  if (pending) {
    throw new SlateNotFoundError("Resolve the open proposal before another one.");
  }
  const voice = readVoice(db, ownerId);
  const resolved = authorSlateComposer(input.composer, 0, voice);
  if (resolved.kind === "question") {
    rememberVoiceSample(db, ownerId, projectId, "composer", input.composer);
    return { result: resolved, project: getProject(db, ownerId, projectId) };
  }
  const flight = `${ownerId}\n${section.id}`;
  if (authorCallsInFlight.has(flight)) {
    throw new SlateHttpError(
      409,
      "author_busy",
      "The Author is already writing this section. The manuscript was not changed.",
    );
  }
  authorCallsInFlight.add(flight);
  try {
    const draft = await callSlateAuthorModel(
      {
        provider: credential.provider,
        apiKey: credential.secret,
        prompt: resolved.prose,
      },
      fetchImpl,
    );
    const shaped = shapeSlateAuthorVoice(draft, voice.samples, voice.enabled);
    rememberVoiceSample(db, ownerId, projectId, "composer", input.composer);
    createProposal(db, ownerId, projectId, {
      sectionId: section.id,
      action: "draft",
      direction: input.composer,
      authored: {
        proposedText: shaped.prose,
        provider: credential.provider,
        model: SLATE_AUTHOR_MODELS[credential.provider],
      },
    });
    return {
      result: { kind: "prose", prose: shaped.prose, voiceNote: shaped.note },
      project: getProject(db, ownerId, projectId),
    };
  } finally {
    authorCallsInFlight.delete(flight);
  }
}

/**
 * The latest stored API key. Subscription sign-in is not a key and cannot call.
 * A too-short secret is rejected the same way as when it is saved.
 */
function readAuthorApiKey(
  db: DatabaseSync,
  ownerId: string,
): { provider: SlateModelProvider; secret: string } | null {
  const rows = db
    .prepare(
      `SELECT provider, secret FROM provider_secrets
        WHERE owner_id = ? AND mode = 'api_key'
        ORDER BY updated_at DESC`,
    )
    .all(ownerId) as Array<{ provider: string; secret: string }>;
  for (const row of rows) {
    if (row.provider !== "openai" && row.provider !== "anthropic") continue;
    const secret = row.secret.trim();
    if (secret.length < SLATE_PROVIDER_SECRET_MIN_LENGTH) {
      throw new SlateHttpError(400, "invalid_secret", "That credential is too short to store.");
    }
    return { provider: row.provider, secret };
  }
  return null;
}

/** Remote Author drafts append. Local proposals still replace the section. */
function manuscriptAfterAccept(existing: string, proposal: Record<string, unknown>): string {
  const proposed = String(proposal.proposed_text);
  const provider = String(proposal.provider);
  if (provider !== "openai" && provider !== "anthropic") return proposed;
  const base = existing.trim();
  const addition = proposed.trim();
  if (!base) return addition;
  if (!addition) return base;
  return `${base}\n\n${addition}`;
}

function proofGrant(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  fromText: string,
  toText: string,
): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS hit FROM proof_grants
        WHERE owner_id = ? AND from_text = ? AND to_text = ?
          AND (project_id = ? OR project_id = '*')`,
    )
    .get(ownerId, fromText, toText, projectId) as { hit: number } | undefined;
  return Boolean(row);
}

/** A long, non-blank selection is the proofreader. Shorter ones stay on the recommender. */
function usesProofreaderModel(selection: string): boolean {
  return selection.trim().length > 0 && selection.length > SLATE_RECOMMENDER_MAX_CHARACTERS;
}

/**
 * Keep a granted pair, and leave every other reading as a proposal.
 * A clear reading writes nothing.
 */
function settleProofreading(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  section: SectionRow,
  reading: SlateProofreading,
): { reading: SlateProofreading; applied: boolean; project: SlateProjectRecord } {
  if (reading.lane === "clear") {
    return { reading, applied: false, project: getProject(db, ownerId, projectId) };
  }
  if (
    proofGrant(db, ownerId, projectId, reading.from, reading.to) &&
    section.prose.includes(reading.from)
  ) {
    saveSectionProse(db, ownerId, projectId, section.id, {
      expectedRevision: section.revision,
      prose: section.prose.replace(reading.from, reading.to),
    });
    return { reading, applied: true, project: getProject(db, ownerId, projectId) };
  }
  return { reading, applied: false, project: getProject(db, ownerId, projectId) };
}

/**
 * One model call for a long selection.
 * No API key refuses in the open and does not invent a local correction.
 */
async function proofreadLongSelection(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  section: SectionRow,
  selection: string,
  fetchImpl: typeof fetch,
): Promise<{ reading: SlateProofreading; applied: boolean; project: SlateProjectRecord }> {
  const credential = readAuthorApiKey(db, ownerId);
  if (!credential) {
    throw new SlateHttpError(
      403,
      "provider_access_required",
      "The Proofreader needs a stored API key. Open Settings, then Provider access, then the API key field. Subscription sign-in does not call a model. No correction was written.",
    );
  }
  assertTextOmitsProviderSecrets(db, ownerId, selection, "selection");
  const flight = `${ownerId}\n${section.id}`;
  if (proofreaderCallsInFlight.has(flight)) {
    throw new SlateHttpError(
      409,
      "proofreader_busy",
      "The Proofreader is already reading this section. The manuscript was not changed.",
    );
  }
  proofreaderCallsInFlight.add(flight);
  try {
    const corrected = await callSlateProofreaderModel(
      {
        provider: credential.provider,
        apiKey: credential.secret,
        passage: selection,
      },
      fetchImpl,
    );
    const unchanged =
      corrected === selection ||
      corrected === selection.trim() ||
      slateProofChangeIsCosmetic(selection, corrected);
    const reading: SlateProofreading = unchanged
      ? { lane: "clear", note: "Nothing to correct in that selection." }
      : { lane: "proofreader", from: selection, to: corrected };
    const fresh = sectionRow(db, ownerId, projectId, section.id);
    return settleProofreading(db, ownerId, projectId, fresh, reading);
  } finally {
    proofreaderCallsInFlight.delete(flight);
  }
}

/**
 * Proofread a selection.
 * A short selection stays a local bracketed recommender edit and does not call.
 * A long selection calls the stored API key's provider once. The result stays a
 * proposal until it is allowed. No key fails in the open and does not invent a correction.
 */
export async function proofreadSectionSelection(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  input: { sectionId: string; selection: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ reading: SlateProofreading; applied: boolean; project: SlateProjectRecord }> {
  const ready = listProviderAccess(db, ownerId).some(
    (item) => item.apiKeyConfigured || item.subscriptionSignedIn,
  );
  if (!ready) {
    throw new SlateHttpError(
      403,
      "provider_access_required",
      "Open Settings, then Provider access, then the API key field, before the Proofreader can read. No model was called.",
    );
  }
  const section = sectionRow(db, ownerId, projectId, input.sectionId);
  if (!usesProofreaderModel(input.selection)) {
    const reading = proofreadSlateSelection(input.selection, undefined, readVoice(db, ownerId));
    return settleProofreading(db, ownerId, projectId, section, reading);
  }
  return proofreadLongSelection(db, ownerId, projectId, section, input.selection, fetchImpl);
}

export function allowProofreading(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  input: {
    sectionId: string;
    from: string;
    to: string;
    permission: SlateProofPermission | "allow";
  },
): SlateProjectRecord {
  const section = sectionRow(db, ownerId, projectId, input.sectionId);
  if (!section.prose.includes(input.from)) {
    throw new SlateHttpError(409, "selection_changed", "That passage changed before it could be allowed.");
  }
  saveSectionProse(db, ownerId, projectId, section.id, {
    expectedRevision: section.revision,
    prose: section.prose.replace(input.from, input.to),
  });
  if (input.permission === "project" || input.permission === "always") {
    db.prepare(
      `INSERT INTO proof_grants (owner_id, project_id, from_text, to_text)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, project_id, from_text, to_text) DO NOTHING`,
    ).run(ownerId, input.permission === "always" ? "*" : projectId, input.from, input.to);
  }
  return getProject(db, ownerId, projectId);
}

export interface SlateAssistantTurn {
  reply: string;
  showKeys: boolean;
  openWhiteboard: boolean;
  rules: string[];
}

function rememberRule(db: DatabaseSync, ownerId: string, projectId: string, rule: string): void {
  const trimmed = rule.trim();
  if (!trimmed) {
    throw new SlateHttpError(400, "empty_rule", "There is no line to save to memory.");
  }
  db.prepare(
    `INSERT INTO assistant_rules (id, owner_id, project_id, rule, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(randomUUID(), ownerId, projectId, trimmed, nowIso());
}

function listRules(db: DatabaseSync, ownerId: string, projectId: string): string[] {
  const rows = db
    .prepare(
      `SELECT rule FROM assistant_rules
        WHERE owner_id = ? AND project_id = ?
        ORDER BY created_at`,
    )
    .all(ownerId, projectId) as Array<{ rule: string }>;
  return rows.map((row) => row.rule);
}

/**
 * Assistant turn. It may ask the Author or the Proofreader for a reading.
 * It never writes the manuscript.
 */
export function assistantTurn(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  input: {
    sectionId: string;
    message: string;
    selection: string;
    previousReply: string;
  },
): SlateAssistantTurn {
  readProjectRow(db, ownerId, projectId);
  const section = sectionRow(db, ownerId, projectId, input.sectionId);
  const before = section.prose;
  const intent = interpretSlateAssistant(input.message, input.previousReply);
  const rules = () => listRules(db, ownerId, projectId);
  if (intent.kind === "keys") {
    return {
      reply: "The key fields are open. They stay on this machine and out of the book.",
      showKeys: true,
      openWhiteboard: false,
      rules: rules(),
    };
  }
  if (intent.kind === "memory") {
    rememberRule(db, ownerId, projectId, intent.rule);
    return {
      reply: "Saved that rule to memory. The manuscript is unchanged.",
      showKeys: false,
      openWhiteboard: false,
      rules: rules(),
    };
  }
  if (intent.kind === "whiteboard") {
    return {
      reply: "The whiteboard is open. Nothing on it is in the manuscript.",
      showKeys: false,
      openWhiteboard: true,
      rules: rules(),
    };
  }
  const ready = listProviderAccess(db, ownerId).some(
    (item) => item.apiKeyConfigured || item.subscriptionSignedIn,
  );
  if (!ready && (intent.kind === "ask-author" || intent.kind === "ask-proofreader")) {
    throw new SlateHttpError(
      403,
      "provider_access_required",
      "Open Settings, then Provider access, then the API key field, before the assistant asks another agent. No model was called.",
    );
  }
  let reply = followSlatePage({
    sectionTitle: section.title,
    pageText: section.prose,
    selection: input.selection,
    question: input.message,
  });
  if (intent.kind === "ask-author") {
    const authored = authorSlateComposer(input.selection.trim() || input.message, 0);
    reply =
      authored.kind === "question"
        ? `I asked the Author. ${authored.question.prompt} I did not write it on the canvas.`
        : `I asked the Author. They would write: “${authored.prose}” I did not put it on the canvas.`;
  }
  if (intent.kind === "ask-proofreader") {
    const reading = proofreadSlateSelection(input.selection.trim() || section.prose);
    reply =
      reading.lane === "clear"
        ? "I asked the Proofreader. They found nothing to propose. The manuscript is unchanged."
        : `I asked the Proofreader. Proposal: ${"bracket" in reading ? reading.bracket : reading.to} It is not applied.`;
  }
  if (section.prose !== before) {
    throw new Error("The assistant changed the manuscript.");
  }
  return { reply, showKeys: false, openWhiteboard: false, rules: rules() };
}

/**
 * Gate for a future remote model call. This does not contact the provider.
 * The deterministic composer stays local and does not use this gate.
 */
export function prepareRemoteModelCall(
  db: DatabaseSync,
  ownerId: string,
  provider: SlateModelProvider,
): void {
  const access = listProviderAccess(db, ownerId).find((item) => item.provider === provider);
  if (!access) {
    throw new SlateHttpError(400, "invalid_provider", "Unknown provider.");
  }
  try {
    assertSlateProviderAccess(access);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Provider access is required.";
    throw new SlateHttpError(403, "provider_access_required", message);
  }
}

/** Redacts stored secrets from an export or transcript string. */
export function redactOwnedSecrets(db: DatabaseSync, ownerId: string, text: string): string {
  return redactSlateSecrets(text, storedProviderSecrets(db, ownerId));
}

function readVoice(
  db: DatabaseSync,
  ownerId: string,
): { enabled: boolean; samples: SlateVoiceSample[] } {
  const setting = db
    .prepare(`SELECT enabled FROM voice_settings WHERE owner_id = ?`)
    .get(ownerId) as { enabled: number } | undefined;
  const rows = db
    .prepare(
      `SELECT project_id, text FROM voice_samples WHERE owner_id = ? ORDER BY created_at ASC`,
    )
    .all(ownerId) as Array<{ project_id: string; text: string }>;
  return {
    enabled: setting?.enabled === 1,
    samples: rows.map((row) => ({ projectId: row.project_id, text: row.text })),
  };
}

export function voiceStatus(db: DatabaseSync, ownerId: string): {
  enabled: boolean;
  sampleCount: number;
  projectCount: number;
  vectorStore: false;
  note: string;
} {
  const voice = readVoice(db, ownerId);
  const projectCount = new Set(voice.samples.map((sample) => sample.projectId)).size;
  return {
    enabled: voice.enabled,
    sampleCount: voice.samples.length,
    projectCount,
    vectorStore: SLATE_VOICE_VECTOR_STORE,
    note: voice.enabled
      ? `Voice is on. ${voice.samples.length} local samples. ${SLATE_VOICE_LOCAL_NOTE}`
      : `Voice is off. ${SLATE_VOICE_LOCAL_NOTE}`,
  };
}

export function setVoiceEnabled(db: DatabaseSync, ownerId: string, enabled: boolean): ReturnType<typeof voiceStatus> {
  db.prepare(
    `INSERT INTO voice_settings (owner_id, enabled) VALUES (?, ?)
     ON CONFLICT(owner_id) DO UPDATE SET enabled = excluded.enabled`,
  ).run(ownerId, enabled ? 1 : 0);
  return voiceStatus(db, ownerId);
}

function rememberVoiceSample(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  source: "canvas" | "composer",
  text: string,
): void {
  const voice = readVoice(db, ownerId);
  if (!voice.enabled) return;
  const sample = text.trim().slice(0, 500);
  if (!sample) return;
  db.prepare(
    `INSERT INTO voice_samples (id, owner_id, project_id, source, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(randomUUID(), ownerId, projectId, source, sample, nowIso());
  const extra = db
    .prepare(
      `SELECT id FROM voice_samples WHERE owner_id = ? ORDER BY created_at DESC`,
    )
    .all(ownerId) as Array<{ id: string }>;
  for (const row of extra.slice(SLATE_VOICE_SAMPLE_LIMIT)) {
    db.prepare(`DELETE FROM voice_samples WHERE id = ?`).run(row.id);
  }
}

export function sparkState(db: DatabaseSync, ownerId: string, projectId: string): {
  turns: Array<{ role: "writer" | "assistant"; text: string }>;
  direction: string | null;
  accepted: boolean;
} {
  readProjectRow(db, ownerId, projectId);
  const turns = db
    .prepare(
      `SELECT role, text FROM spark_turns WHERE owner_id = ? AND project_id = ? ORDER BY rowid ASC`,
    )
    .all(ownerId, projectId) as Array<{ role: string; text: string }>;
  const pending = db
    .prepare(`SELECT direction, accepted FROM spark_directions WHERE owner_id = ? AND project_id = ?`)
    .get(ownerId, projectId) as { direction: string; accepted: number } | undefined;
  return {
    turns: turns.map((turn) => ({
      role: turn.role === "assistant" ? "assistant" : "writer",
      text: turn.text,
    })),
    direction: pending && pending.accepted === 0 ? pending.direction : null,
    accepted: pending?.accepted === 1,
  };
}

export function sparkTalk(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  message: string,
): { reply: string; direction: string | null; prose: string } {
  const project = readProjectRow(db, ownerId, projectId);
  const scene = db
    .prepare(
      `SELECT prose FROM sections WHERE owner_id = ? AND project_id = ? AND kind = 'scene' ORDER BY ordinal ASC LIMIT 1`,
    )
    .get(ownerId, projectId) as { prose: string } | undefined;
  const before = scene?.prose ?? "";
  const turn = sparkSlateTurn({
    title: String(project.title),
    spark: String(project.spark_resolved),
    message,
  });
  const stamp = nowIso();
  db.prepare(
    `INSERT INTO spark_turns (id, owner_id, project_id, role, text, created_at) VALUES (?, ?, ?, 'writer', ?, ?)`,
  ).run(randomUUID(), ownerId, projectId, message.trim(), stamp);
  db.prepare(
    `INSERT INTO spark_turns (id, owner_id, project_id, role, text, created_at) VALUES (?, ?, ?, 'assistant', ?, ?)`,
  ).run(randomUUID(), ownerId, projectId, turn.reply, stamp);
  if (turn.direction) {
    db.prepare(
      `INSERT INTO spark_directions (owner_id, project_id, direction, accepted)
       VALUES (?, ?, ?, 0)
       ON CONFLICT(owner_id, project_id) DO UPDATE SET direction = excluded.direction
       WHERE spark_directions.accepted = 0`,
    ).run(ownerId, projectId, turn.direction);
  }
  const after = (
    db
      .prepare(
        `SELECT prose FROM sections WHERE owner_id = ? AND project_id = ? AND kind = 'scene' ORDER BY ordinal ASC LIMIT 1`,
      )
      .get(ownerId, projectId) as { prose: string } | undefined
  )?.prose ?? "";
  if (after !== before) {
    throw new SlateHttpError(500, "spark_wrote", "Spark changed the manuscript before it was accepted.");
  }
  return { reply: turn.reply, direction: turn.direction, prose: after };
}

export function acceptSparkDirection(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
): SlateProjectRecord {
  const pending = db
    .prepare(
      `SELECT direction FROM spark_directions WHERE owner_id = ? AND project_id = ? AND accepted = 0`,
    )
    .get(ownerId, projectId) as { direction: string } | undefined;
  if (!pending) {
    throw new SlateHttpError(400, "no_direction", "Choose a direction before it can be written.");
  }
  const scene = db
    .prepare(
      `SELECT id, revision, prose FROM sections
        WHERE owner_id = ? AND project_id = ? AND kind = 'scene'
        ORDER BY ordinal ASC LIMIT 1`,
    )
    .get(ownerId, projectId) as { id: string; revision: number; prose: string } | undefined;
  if (!scene) throw new SlateHttpError(404, "missing_section", "This project has no scene.");
  if (scene.prose.trim()) {
    throw new SlateHttpError(409, "manuscript_started", "The manuscript already has prose.");
  }
  saveSectionProse(db, ownerId, projectId, scene.id, {
    expectedRevision: scene.revision,
    prose: pending.direction,
  });
  db.prepare(
    `UPDATE spark_directions SET accepted = 1 WHERE owner_id = ? AND project_id = ?`,
  ).run(ownerId, projectId);
  return getProject(db, ownerId, projectId);
}

export function listWorkflowCommands(db: DatabaseSync, ownerId: string): SlateWorkflowCommand[] {
  const rows = db
    .prepare(`SELECT name, body FROM workflow_commands WHERE owner_id = ? ORDER BY name`)
    .all(ownerId) as Array<{ name: string; body: string }>;
  return rows;
}

export function saveWorkflowCommand(
  db: DatabaseSync,
  ownerId: string,
  command: SlateWorkflowCommand,
): SlateWorkflowCommand {
  const name = command.name.trim().toLowerCase().replace(/^\//, "");
  const body = command.body.trim();
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(name) || name === "workflow") {
    throw new SlateHttpError(400, "invalid_command", "A workflow command needs a short name other than workflow.");
  }
  if (!body) throw new SlateHttpError(400, "invalid_command", "A workflow command needs text.");
  db.prepare(
    `INSERT INTO workflow_commands (owner_id, name, body, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(owner_id, name) DO UPDATE SET body = excluded.body`,
  ).run(ownerId, name, body, nowIso());
  return { name, body };
}

export interface SlateShelfSession {
  id: string;
  title: string;
  collapsed: boolean;
  messages: Array<{ role: "writer" | "chat"; text: string }>;
}

export function listShelfSessions(db: DatabaseSync, ownerId: string): SlateShelfSession[] {
  const sessions = db
    .prepare(
      `SELECT id, title, collapsed FROM shelf_sessions WHERE owner_id = ? ORDER BY created_at DESC`,
    )
    .all(ownerId) as Array<{ id: string; title: string; collapsed: number }>;
  return sessions.map((session) => ({
    id: session.id,
    title: session.title,
    collapsed: session.collapsed === 1,
    messages: (
      db
        .prepare(
          `SELECT role, text FROM shelf_messages WHERE session_id = ? ORDER BY rowid ASC`,
        )
        .all(session.id) as Array<{ role: string; text: string }>
    ).map((message) => ({
      role: message.role === "chat" ? "chat" : "writer",
      text: message.text,
    })),
  }));
}

export function createShelfSession(db: DatabaseSync, ownerId: string): SlateShelfSession {
  const id = randomUUID();
  const count = (
    db.prepare(`SELECT COUNT(*) AS n FROM shelf_sessions WHERE owner_id = ?`).get(ownerId) as {
      n: number;
    }
  ).n;
  db.prepare(
    `INSERT INTO shelf_sessions (id, owner_id, title, collapsed, created_at) VALUES (?, ?, ?, 0, ?)`,
  ).run(id, ownerId, `Session ${count + 1}`, nowIso());
  return { id, title: `Session ${count + 1}`, collapsed: false, messages: [] };
}

export function setShelfSessionCollapsed(
  db: DatabaseSync,
  ownerId: string,
  sessionId: string,
  collapsed: boolean,
): void {
  const result = db
    .prepare(`UPDATE shelf_sessions SET collapsed = ? WHERE id = ? AND owner_id = ?`)
    .run(collapsed ? 1 : 0, sessionId, ownerId);
  if (result.changes !== 1) throw new SlateHttpError(404, "missing_session", "That shelf session is gone.");
}

export function talkOnShelf(
  db: DatabaseSync,
  ownerId: string,
  sessionId: string,
  message: string,
): SlateShelfSession {
  const session = db
    .prepare(`SELECT id, title FROM shelf_sessions WHERE id = ? AND owner_id = ?`)
    .get(sessionId, ownerId) as { id: string; title: string } | undefined;
  if (!session) throw new SlateHttpError(404, "missing_session", "That shelf session is gone.");
  const text = message.trim();
  if (!text) throw new SlateHttpError(400, "invalid_body", "The shelf chat needs a message.");
  const stamp = nowIso();
  db.prepare(
    `INSERT INTO shelf_messages (id, session_id, role, text, created_at) VALUES (?, ?, 'writer', ?, ?)`,
  ).run(randomUUID(), sessionId, text, stamp);
  const cards = listProjects(db, ownerId);
  const reply = answerSlateShelfChat(text, cards, listWorkflowCommands(db, ownerId));
  db.prepare(
    `INSERT INTO shelf_messages (id, session_id, role, text, created_at) VALUES (?, ?, 'chat', ?, ?)`,
  ).run(randomUUID(), sessionId, reply, stamp);
  if (text.length <= 48) {
    db.prepare(`UPDATE shelf_sessions SET title = ? WHERE id = ?`).run(text, sessionId);
  }
  return listShelfSessions(db, ownerId).find((item) => item.id === sessionId)!;
}

export function setDirectionScope(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  scope: SlateDirectionScope,
): void {
  readProjectRow(db, ownerId, projectId);
  db.prepare(
    `UPDATE projects SET direction_scope = ? WHERE id = ? AND owner_id = ?`,
  ).run(scope, projectId, ownerId);
}

function contractFacts(db: DatabaseSync, ownerId: string, projectId: string): SlateContractFact[] {
  const rows = db
    .prepare(
      `SELECT fact_key, fact_value FROM contract_facts
        WHERE owner_id = ? AND project_id = ? ORDER BY fact_key`,
    )
    .all(ownerId, projectId) as Array<{ fact_key: string; fact_value: string }>;
  return rows.map((row) => ({ key: row.fact_key, value: row.fact_value }));
}

function contractFiles(db: DatabaseSync, ownerId: string, projectId: string): SlateContractFile[] {
  const rows = db
    .prepare(
      `SELECT name, content_hash, data_block FROM contract_files
        WHERE owner_id = ? AND project_id = ? ORDER BY name`,
    )
    .all(ownerId, projectId) as Array<{ name: string; content_hash: string; data_block: string }>;
  return rows.map((row) => ({
    name: row.name,
    contentHash: row.content_hash,
    dataBlock: row.data_block,
  }));
}

export function projectContracts(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  sectionId: string,
): SlateContractMap & { facts: SlateContractFact[]; files: SlateContractFile[] } {
  const section = sectionRow(db, ownerId, projectId, sectionId);
  const facts = contractFacts(db, ownerId, projectId);
  const files = contractFiles(db, ownerId, projectId);
  return { ...projectSlateContractMap({ prose: section.prose, facts, files }), facts, files };
}

export function saveContractFact(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  fact: SlateContractFact,
): void {
  readProjectRow(db, ownerId, projectId);
  const key = fact.key.trim();
  const value = fact.value.trim();
  if (!key || !value) {
    throw new SlateHttpError(400, "invalid_fact", "A contract fact needs a key and a value.");
  }
  db.prepare(
    `INSERT INTO contract_facts (owner_id, project_id, fact_key, fact_value)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(owner_id, project_id, fact_key) DO UPDATE SET fact_value = excluded.fact_value`,
  ).run(ownerId, projectId, key, value);
}

export function saveContractFile(
  db: DatabaseSync,
  ownerId: string,
  projectId: string,
  name: string,
  contents: string,
): SlateContractFile {
  readProjectRow(db, ownerId, projectId);
  const file = slateFileDataBlock(name.trim(), contents);
  if (!file.name) throw new SlateHttpError(400, "invalid_file", "A contract file needs a name.");
  db.prepare(
    `INSERT INTO contract_files (owner_id, project_id, name, content_hash, data_block)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, project_id, name)
     DO UPDATE SET content_hash = excluded.content_hash, data_block = excluded.data_block`,
  ).run(ownerId, projectId, file.name, file.contentHash, file.dataBlock);
  return file;
}
