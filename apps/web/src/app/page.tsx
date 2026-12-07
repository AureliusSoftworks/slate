"use client";

import { useEffect, useMemo, useState } from "react";
import {
  SLATE_CONTINUITY_CAPABILITY_VERSION,
  SLATE_FULL_BOOK_PAGE_CHARACTERS,
  SLATE_SCOPE_WORD_TARGETS,
  resolveSlateSpark,
  workingTitleFromSpark,
  type SlateDirectionScope,
} from "@slate/shared";
import { ManuscriptEditor } from "./editor";

type Phase = "shape" | "draft" | "refine";
type Theme = "light" | "dark" | "contrast";

interface Section {
  id: string;
  parentSectionId: string | null;
  kind: "act" | "chapter" | "scene" | "imported";
  ordinal: number;
  title: string;
  summary: string;
  locked: boolean;
  lockedRanges: Array<{ id: string; start: number; end: number; label: string }>;
  revision: number;
  prose: string;
  proseHash: string;
  status: string;
}

interface Proposal {
  id: string;
  sectionId: string;
  action: string;
  direction: string;
  scope: SlateDirectionScope;
  proposedText: string;
  status: "pending" | "accepted" | "rejected";
  provider: string;
  model: string;
  contentHash: string;
  baseRevision: number;
}

interface Source {
  id: string;
  sectionId: string;
  sourceRevision: number;
  contentHash: string;
  authority: string;
  kind: string;
}

interface Project {
  id: string;
  title: string;
  titleOrigin: string;
  sourceLane: "spark" | "import";
  sparkTemplate: string;
  sparkResolved: string;
  premise: string;
  phase: Phase;
  directionScope: SlateDirectionScope;
  planApproved: boolean;
  sections: Section[];
  proposals: Proposal[];
  sources: Source[];
  characters: Array<{ id: string; name: string; role: string }>;
  threads: Array<{ id: string; label: string; status: string }>;
}

interface ShelfCard {
  id: string;
  title: string;
  phase: string;
  updatedAt: string;
}

const DRAFT_KEY = "slate-draft-journal";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json()) as T & { message?: string; error?: string };
  if (!response.ok) {
    const error = new Error(body.message || "Request failed") as Error & {
      status?: number;
      code?: string;
    };
    error.status = response.status;
    error.code = body.error;
    throw error;
  }
  return body;
}

export default function HomePage() {
  const [projects, setProjects] = useState<ShelfCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [creating, setCreating] = useState(false);

  async function refreshShelf() {
    const body = await api<{ projects: ShelfCard[] }>("/api/projects");
    setProjects(body.projects);
  }

  useEffect(() => {
    refreshShelf().catch((reason: Error) => setError(reason.message));
  }, []);

  async function openProject(id: string) {
    setError(null);
    const body = await api<{ project: Project }>(`/api/projects/${id}`);
    setProject(body.project);
  }

  if (project) {
    return (
      <Desk
        project={project}
        onChange={setProject}
        onClose={() => {
          setProject(null);
          refreshShelf().catch((reason: Error) => setError(reason.message));
        }}
      />
    );
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          Slate
          <small>The AI writes. The writer directs.</small>
        </div>
      </header>
      <section className="shelf">
        <h1>Shelf</h1>
        <p className="lede">
          One local desk. Continuity in this session is deterministic only
          ({SLATE_CONTINUITY_CAPABILITY_VERSION}). The auxiliary model, Review
          Circle, Atmosphere, and voice-learning Mirror are not part of this
          session.
        </p>
        {error ? <p className="error">{error}</p> : null}
        {projects === null ? <p className="empty">Loading the shelf…</p> : null}
        {projects?.length === 0 ? <p className="empty">No projects yet.</p> : null}
        <div className="cards">
          {projects?.map((card) => (
            <button key={card.id} className="card" onClick={() => openProject(card.id)}>
              <strong>{card.title}</strong>
              <span>{card.phase}</span>
            </button>
          ))}
        </div>
        {creating ? (
          <CreateForm
            onCancel={() => setCreating(false)}
            onCreated={(next) => {
              setCreating(false);
              setProject(next);
            }}
            onError={setError}
          />
        ) : (
          <p>
            <button className="primary" onClick={() => setCreating(true)}>
              New project
            </button>
          </p>
        )}
      </section>
    </main>
  );
}

function CreateForm({
  onCancel,
  onCreated,
  onError,
}: {
  onCancel: () => void;
  onCreated: (project: Project) => void;
  onError: (message: string) => void;
}) {
  const [lane, setLane] = useState<"spark" | "import">("spark");
  const [spark, setSpark] = useState("{NAME} reaches {PLACE} at {HOUR} with {OBJECT}.");
  const [roll, setRoll] = useState(0);
  const [imported, setImported] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const resolved = useMemo(() => resolveSlateSpark(spark, roll), [spark, roll]);
  const suggested =
    lane === "import" ? workingTitleFromSpark(imported) : workingTitleFromSpark(resolved.resolved);

  async function create() {
    setBusy(true);
    try {
      const body = await api<{ project: Project }>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          lane,
          title: title.trim(),
          sparkTemplate: lane === "spark" ? spark : "",
          wildcardRoll: roll,
          importedText: lane === "import" ? imported : "",
          proseMode: "offline",
        }),
      });
      onCreated(body.project);
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "Could not create the project.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="panel form"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <div className="row">
        <button type="button" className={lane === "spark" ? "primary" : ""} onClick={() => setLane("spark")}>
          Spark
        </button>
        <button type="button" className={lane === "import" ? "primary" : ""} onClick={() => setLane("import")}>
          Import
        </button>
      </div>
      {lane === "spark" ? (
        <>
          <label>
            Creative spark
            <textarea value={spark} onChange={(event) => setSpark(event.target.value)} />
          </label>
          <p>
            Resolved: {resolved.resolved}{" "}
            <button type="button" onClick={() => setRoll((value) => value + 1)}>
              Reroll wildcards
            </button>
          </p>
        </>
      ) : (
        <label>
          Imported material
          <textarea
            value={imported}
            onChange={(event) => setImported(event.target.value)}
            placeholder="Paste prose or notes. This replaces the spark."
          />
        </label>
      )}
      <label>
        Working title
        <input
          value={title}
          placeholder={suggested || "Untitled story"}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <p className="empty">
        {title.trim()
          ? "This title is yours."
          : `Confirm the working title “${suggested || "Untitled story"}”, or type your own.`}
      </p>
      <div className="row">
        <button className="primary" disabled={busy} type="submit">
          Create project
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Desk({
  project,
  onChange,
  onClose,
}: {
  project: Project;
  onChange: (project: Project) => void;
  onClose: () => void;
}) {
  const [focusId, setFocusId] = useState<string | null>(
    project.sections.find((section) => section.kind === "scene" || section.kind === "imported")
      ?.id ?? project.sections[0]?.id ?? null,
  );
  const [projection, setProjection] = useState<
    "structure" | "cast" | "threads" | "arcs" | "timeline" | "world"
  >("structure");
  const [inspectorMode, setInspectorMode] = useState<"evidence" | "revision" | "history" | "character">("evidence");
  const [focusMode, setFocusMode] = useState(false);
  const [reading, setReading] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");
  const [motion, setMotion] = useState<"full" | "reduce">("full");
  const [saveState, setSaveState] = useState("Saved");
  const [conflict, setConflict] = useState<string | null>(null);
  const [direction, setDirection] = useState("");
  const [premise, setPremise] = useState(project.premise);
  const [error, setError] = useState<string | null>(null);
  const [recovered, setRecovered] = useState<string | null>(null);
  const section = project.sections.find((item) => item.id === focusId) ?? null;
  const pending = project.proposals.find(
    (proposal) => proposal.sectionId === section?.id && proposal.status === "pending",
  );

  useEffect(() => {
    const storedTheme = window.localStorage.getItem("slate-theme");
    const storedMotion = window.localStorage.getItem("slate-motion");
    if (storedTheme === "dark" || storedTheme === "contrast" || storedTheme === "light") {
      setTheme(storedTheme);
    }
    if (storedMotion === "reduce") setMotion("reduce");
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.motion = motion;
    window.localStorage.setItem("slate-theme", theme);
    window.localStorage.setItem("slate-motion", motion);
  }, [theme, motion]);

  useEffect(() => {
    if (!section) return;
    const raw = window.localStorage.getItem(draftKey(project.id, section.id));
    if (!raw) return;
    try {
      const journal = JSON.parse(raw) as { revision: number; prose: string };
      if (journal.revision === section.revision && journal.prose !== section.prose) {
        setRecovered(journal.prose);
      }
    } catch {
      setError("The draft journal could not be read.");
    }
  }, [project.id, section?.id, section?.revision, section?.prose]);

  useEffect(() => {
    if (pending) setInspectorMode("revision");
  }, [pending?.id]);

  async function saveProse(prose: string, expectedRevision: number) {
    if (!section) return;
    setSaveState("Saving");
    setConflict(null);
    try {
      const body = await api<{ section: Section }>(
        `/api/projects/${project.id}/sections/${section.id}`,
        {
          method: "PUT",
          body: JSON.stringify({ expectedRevision, prose }),
        },
      );
      window.localStorage.removeItem(draftKey(project.id, section.id));
      onChange({
        ...project,
        sections: project.sections.map((item) =>
          item.id === body.section.id ? { ...item, ...body.section } : item,
        ),
      });
      setSaveState("Saved");
      setRecovered(null);
    } catch (reason) {
      const coded = reason as Error & { code?: string };
      if (coded.code === "stale_revision") {
        setSaveState("Conflict");
        setConflict("A newer revision is already saved. Your text is still in the editor.");
        return;
      }
      setSaveState("Not saved");
      setError(coded.message);
    }
  }

  async function patch(body: unknown) {
    const next = await api<{ project: Project }>(`/api/projects/${project.id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    onChange(next.project);
  }

  async function propose(action: string) {
    if (!section) return;
    setError(null);
    try {
      await api(`/api/projects/${project.id}/proposals`, {
        method: "POST",
        body: JSON.stringify({
          sectionId: section.id,
          action,
          direction,
          scope: project.directionScope,
        }),
      });
      const next = await api<{ project: Project }>(`/api/projects/${project.id}`);
      onChange(next.project);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The proposal failed.");
    }
  }

  async function resolve(decision: "accept" | "reject") {
    if (!pending) return;
    const next = await api<{ project: Project }>(
      `/api/projects/${project.id}/proposals/${pending.id}/${decision}`,
      { method: "POST" },
    );
    onChange(next.project);
  }

  const book = useMemo(() => paginate(project.sections), [project.sections]);

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          {project.title}
          <small>
            {project.phase} · {project.sourceLane} · deterministic continuity{" "}
            {SLATE_CONTINUITY_CAPABILITY_VERSION}
          </small>
        </div>
        <div className="top-actions">
          <span className={conflict ? "save-state conflict" : "save-state"}>{saveState}</span>
          <button className="mobile-only" onClick={() => setShowMap((value) => !value)}>Story Map</button>
          <button className="mobile-only" onClick={() => setShowInspector((value) => !value)}>Inspector</button>
          <button onClick={() => setFocusMode((value) => !value)}>
            {focusMode ? "Exit focus" : "Focus"}
          </button>
          <button onClick={() => setReading((value) => !value)}>
            {reading ? "Back to desk" : "Read book"}
          </button>
          <select
            aria-label="Theme"
            value={theme}
            onChange={(event) => setTheme(event.target.value as Theme)}
          >
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="contrast">High contrast</option>
          </select>
          <button onClick={() => setMotion((value) => (value === "reduce" ? "full" : "reduce"))}>
            {motion === "reduce" ? "Motion reduced" : "Reduce motion"}
          </button>
          <button onClick={onClose}>Shelf</button>
        </div>
      </header>
      {error ? <p className="error">{error}</p> : null}
      {conflict ? <p className="error">{conflict}</p> : null}
      {reading ? (
        <div className="canvas">
          <div className="reader">
            <h1>{project.title}</h1>
            <p className="empty">A reading projection. It is not a second manuscript.</p>
            {book.map((page, index) => (
              <article key={index}>
                <div className="page-mark">Page {index + 1}</div>
                {page.map((block) => (
                  <section key={block.id}>
                    <h2>{block.title}</h2>
                    <p style={{ whiteSpace: "pre-wrap" }}>{block.text}</p>
                  </section>
                ))}
              </article>
            ))}
          </div>
        </div>
      ) : (
        <div
          className={`desk${focusMode ? " focus" : ""}${showMap ? " show-map" : ""}${
            showInspector ? " show-inspector" : ""
          }`}
        >
          <aside className="map">
            <div className="row projections">
              {(["structure", "cast", "threads", "arcs", "timeline", "world"] as const).map((name) => (
                <button key={name} onClick={() => setProjection(name)}>
                  {name}
                </button>
              ))}
            </div>
            {projection === "structure" ? (
              <StructureMap
                project={project}
                focusId={focusId}
                onFocus={(id) => {
                  setFocusId(id);
                  setShowMap(false);
                }}
                onReorder={async (sections) => {
                  await patch({ sections });
                }}
              />
            ) : null}
            {projection === "cast" ? (
              <CastProjection
                project={project}
                onAdd={async (name, role) => {
                  const next = await api<{ project: Project }>(
                    `/api/projects/${project.id}/characters`,
                    { method: "POST", body: JSON.stringify({ name, role }) },
                  );
                  onChange(next.project);
                  setInspectorMode("character");
                }}
                onSelect={() => setInspectorMode("character")}
              />
            ) : null}
            {projection === "threads" ? (
              <ThreadProjection
                project={project}
                onAdd={async (label) => {
                  const next = await api<{ project: Project }>(
                    `/api/projects/${project.id}/threads`,
                    { method: "POST", body: JSON.stringify({ label }) },
                  );
                  onChange(next.project);
                }}
              />
            ) : null}
            {projection === "arcs" || projection === "timeline" || projection === "world" ? (
              <p className="empty">
                This projection stays empty until deterministic records exist for it.
                No auxiliary extractor is running in this session.
              </p>
            ) : null}
          </aside>
          <section className="canvas">
            <div className="manuscript">
              {project.phase === "shape" ? (
                <label>
                  Premise
                  <textarea value={premise} onChange={(event) => setPremise(event.target.value)} />
                </label>
              ) : null}
              {section ? (
                <>
                  <p className="kind">{section.kind}{section.locked ? " · locked" : ""}</p>
                  <h1>{section.title}</h1>
                  {recovered ? (
                    <p className="proposal">
                      Recovered the last unsaved window.{" "}
                      <button
                        onClick={() => {
                          void saveProse(recovered, section.revision);
                        }}
                      >
                        Keep it
                      </button>
                    </p>
                  ) : null}
                  <ManuscriptEditor
                    sectionId={section.id}
                    revision={section.revision}
                    prose={recovered ?? section.prose}
                    onDraft={(prose) => {
                      window.localStorage.setItem(
                        draftKey(project.id, section.id),
                        JSON.stringify({ revision: section.revision, prose }),
                      );
                    }}
                    onSave={(prose) => saveProse(prose, section.revision)}
                  />
                  {pending ? (
                    <div className="proposal">
                      <h3>Proposal · {pending.action}</h3>
                      <p style={{ whiteSpace: "pre-wrap" }}>{pending.proposedText || "(empty cut)"}</p>
                      <p className="empty">
                        {pending.provider} / {pending.model} · {pending.contentHash.slice(0, 12)}
                      </p>
                      <div className="row">
                        <button className="primary" onClick={() => void resolve("accept")}>
                          Accept
                        </button>
                        <button onClick={() => void resolve("reject")}>Reject</button>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="empty">Choose a section in the Story Map.</p>
              )}
            </div>
          </section>
          <aside className="inspector">
            <Inspector
              mode={inspectorMode}
              onMode={setInspectorMode}
              project={project}
              section={section}
              pending={pending ?? null}
            />
          </aside>
          <form
            className="director"
            onSubmit={(event) => {
              event.preventDefault();
              void propose(section && section.prose.length > 0 ? "direct" : "draft");
            }}
          >
            <div className="row">
              <span>Direct</span>
              <select
                aria-label="Editable scope"
                value={project.directionScope}
                onChange={(event) => {
                  const scope = event.target.value as SlateDirectionScope;
                  void api(`/api/projects/${project.id}/scope`, {
                    method: "PUT",
                    body: JSON.stringify({ scope }),
                  }).then((body) => onChange((body as { project: Project }).project));
                }}
              >
                {(Object.keys(SLATE_SCOPE_WORD_TARGETS) as SlateDirectionScope[]).map((scope) => (
                  <option key={scope} value={scope}>
                    {scope} · {SLATE_SCOPE_WORD_TARGETS[scope]} words
                  </option>
                ))}
              </select>
              {!project.planApproved ? (
                <button
                  type="button"
                  onClick={() => void patch({ premise, approvePlan: true })}
                >
                  Approve plan
                </button>
              ) : null}
              {project.phase === "shape" ? (
                <button type="button" onClick={() => void patch({ premise })}>
                  Save premise
                </button>
              ) : null}
            </div>
            <label>
              Direction
              <input
                value={direction}
                onChange={(event) => setDirection(event.target.value)}
                placeholder="A direction, not a chat."
              />
            </label>
            <div className="row actions">
              <button className="primary" type="button" disabled={!section || !project.planApproved && section?.kind !== "imported"} onClick={() => void propose("draft")}>
                Draft scene
              </button>
              {(["deepen", "condense", "rewrite", "reframe", "cut"] as const).map((action) => (
                <button key={action} type="button" disabled={!section} onClick={() => void propose(action)}>
                  {action}
                </button>
              ))}
              <button type="submit" disabled={!section}>
                Send direction
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}

function draftKey(projectId: string, sectionId: string): string {
  return `${DRAFT_KEY}:${projectId}:${sectionId}`;
}

function StructureMap({
  project,
  focusId,
  onFocus,
  onReorder,
}: {
  project: Project;
  focusId: string | null;
  onFocus: (id: string) => void;
  onReorder: (
    sections: Array<{ id: string; ordinal: number; locked?: boolean }>,
  ) => Promise<void>;
}) {
  const ordered = [...project.sections].sort((a, b) => a.ordinal - b.ordinal);
  async function move(index: number, delta: number) {
    const next = ordered.slice();
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
    await onReorder(next.map((section, ordinal) => ({ id: section.id, ordinal })));
  }
  return (
    <div className="tree">
      {ordered.map((section, index) => (
        <div className="node" data-kind={section.kind} key={section.id}>
          <button
            className={section.id === focusId ? "item active" : "item"}
            onClick={() => onFocus(section.id)}
          >
            <span className="kind">{section.kind}</span> {section.title}
          </button>
          <div className="row quiet-row">
            <button className="quiet" type="button" onClick={() => void move(index, -1)}>
              Up
            </button>
            <button className="quiet" type="button" onClick={() => void move(index, 1)}>
              Down
            </button>
            <button
              className="quiet"
              type="button"
              onClick={() =>
                void onReorder(
                  ordered.map((item) => ({
                    id: item.id,
                    ordinal: item.ordinal,
                    locked: item.id === section.id ? !item.locked : item.locked,
                  })),
                )
              }
            >
              {section.locked ? "Unlock" : "Lock"}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function CastProjection({
  project,
  onAdd,
  onSelect,
}: {
  project: Project;
  onAdd: (name: string, role: string) => Promise<void>;
  onSelect: () => void;
}) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  return (
    <div className="form">
      {project.characters.length === 0 ? <p className="empty">No cast yet.</p> : null}
      {project.characters.map((character) => (
        <button key={character.id} onClick={onSelect}>
          {character.name}
        </button>
      ))}
      <input value={name} placeholder="Name" onChange={(event) => setName(event.target.value)} />
      <input value={role} placeholder="Role" onChange={(event) => setRole(event.target.value)} />
      <button
        type="button"
        onClick={() => {
          if (!name.trim()) return;
          void onAdd(name, role);
          setName("");
          setRole("");
        }}
      >
        Add character
      </button>
    </div>
  );
}

function ThreadProjection({
  project,
  onAdd,
}: {
  project: Project;
  onAdd: (label: string) => Promise<void>;
}) {
  const [label, setLabel] = useState("");
  return (
    <div className="form">
      {project.threads.length === 0 ? <p className="empty">No threads yet.</p> : null}
      {project.threads.map((thread) => (
        <p key={thread.id}>
          {thread.label} · {thread.status}
        </p>
      ))}
      <input value={label} placeholder="Thread" onChange={(event) => setLabel(event.target.value)} />
      <button
        type="button"
        onClick={() => {
          if (!label.trim()) return;
          void onAdd(label);
          setLabel("");
        }}
      >
        Add thread
      </button>
    </div>
  );
}

function Inspector({
  mode,
  onMode,
  project,
  section,
  pending,
}: {
  mode: "evidence" | "revision" | "history" | "character";
  onMode: (mode: "evidence" | "revision" | "history" | "character") => void;
  project: Project;
  section: Section | null;
  pending: Proposal | null;
}) {
  const sources = project.sources.filter((source) => source.sectionId === section?.id);
  return (
    <div>
      <div className="row">
        <button type="button" onClick={() => onMode("evidence")}>Evidence</button>
        <button type="button" onClick={() => onMode("revision")}>Revision</button>
        <button type="button" onClick={() => onMode("history")}>History</button>
        <button type="button" onClick={() => onMode("character")}>Character</button>
      </div>
      {mode === "evidence" ? (
        <div>
          <h2>Continuity evidence</h2>
          <p className="empty">
            Deterministic sources only. Auxiliary extraction is not running.
          </p>
          {sources.length === 0 ? <p className="empty">No settled prose yet.</p> : null}
          {sources.map((source) => (
            <p key={source.id}>
              rev {source.sourceRevision} · {source.authority} · {source.kind}
              <br />
              <code>{source.contentHash}</code>
            </p>
          ))}
        </div>
      ) : null}
      {mode === "revision" ? (
        <div>
          <h2>Revision</h2>
          {pending ? (
            <p>
              {pending.action} is waiting. Accepting it is the only way this proposal
              becomes manuscript.
            </p>
          ) : (
            <p className="empty">No open proposal.</p>
          )}
        </div>
      ) : null}
      {mode === "history" ? (
        <div>
          <h2>History</h2>
          {project.proposals.map((proposal) => (
            <p key={proposal.id}>
              {proposal.action} · {proposal.status}
            </p>
          ))}
          {section ? (
            <p className="empty">
              Section revision {section.revision}. Locks {section.lockedRanges.length}.
            </p>
          ) : null}
        </div>
      ) : null}
      {mode === "character" ? (
        <div>
          <h2>Character</h2>
          {project.characters.length === 0 ? (
            <p className="empty">Add someone from Cast. This record is writer authority.</p>
          ) : (
            project.characters.map((character) => (
              <p key={character.id}>
                <strong>{character.name}</strong>
                <br />
                {character.role || "Role unset"}
              </p>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

function paginate(sections: Section[]): Array<Array<{ id: string; title: string; text: string }>> {
  const pages: Array<Array<{ id: string; title: string; text: string }>> = [];
  let current: Array<{ id: string; title: string; text: string }> = [];
  let used = 0;
  for (const section of [...sections].sort((a, b) => a.ordinal - b.ordinal)) {
    const text = section.prose;
    if (used > 0 && used + text.length > SLATE_FULL_BOOK_PAGE_CHARACTERS) {
      pages.push(current);
      current = [];
      used = 0;
    }
    current.push({ id: section.id, title: section.title, text });
    used += text.length;
  }
  if (current.length > 0) pages.push(current);
  return pages;
}
