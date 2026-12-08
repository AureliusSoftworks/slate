import { DatabaseSync } from "node:sqlite";

/** Opens the local SQLite file. Tests pass ":memory:". */
export function openSlateDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS series (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      series_id TEXT NOT NULL,
      title TEXT NOT NULL,
      title_origin TEXT NOT NULL,
      source_lane TEXT NOT NULL,
      spark_template TEXT NOT NULL,
      spark_resolved TEXT NOT NULL,
      premise TEXT NOT NULL,
      phase TEXT NOT NULL,
      prose_mode TEXT NOT NULL,
      direction_scope TEXT NOT NULL,
      plan_approved INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sections (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      parent_section_id TEXT,
      kind TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      direction TEXT NOT NULL,
      status TEXT NOT NULL,
      locked INTEGER NOT NULL,
      locked_ranges_json TEXT NOT NULL,
      revision INTEGER NOT NULL,
      document_json TEXT NOT NULL,
      document_hash TEXT NOT NULL,
      prose TEXT NOT NULL,
      prose_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      section_id TEXT NOT NULL,
      action TEXT NOT NULL,
      direction TEXT NOT NULL,
      scope TEXT NOT NULL,
      original_text TEXT NOT NULL,
      proposed_text TEXT NOT NULL,
      status TEXT NOT NULL,
      base_revision INTEGER NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      target_artifact TEXT NOT NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      section_id TEXT NOT NULL,
      source_revision INTEGER NOT NULL,
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      authority TEXT NOT NULL,
      kind TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contract_facts (
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      fact_key TEXT NOT NULL,
      fact_value TEXT NOT NULL,
      PRIMARY KEY (owner_id, project_id, fact_key)
    );

    CREATE TABLE IF NOT EXISTS contract_files (
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      data_block TEXT NOT NULL,
      PRIMARY KEY (owner_id, project_id, name)
    );

    CREATE TABLE IF NOT EXISTS spark_turns (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS spark_directions (
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      direction TEXT NOT NULL,
      accepted INTEGER NOT NULL,
      PRIMARY KEY (owner_id, project_id)
    );

    CREATE TABLE IF NOT EXISTS workflow_commands (
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (owner_id, name)
    );

    CREATE TABLE IF NOT EXISTS shelf_sessions (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      collapsed INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shelf_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS voice_settings (
      owner_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS voice_samples (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      source TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assistant_rules (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      rule TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS proof_grants (
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      from_text TEXT NOT NULL,
      to_text TEXT NOT NULL,
      PRIMARY KEY (owner_id, project_id, from_text, to_text)
    );

    CREATE TABLE IF NOT EXISTS provider_secrets (
      owner_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      mode TEXT NOT NULL,
      secret TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (owner_id, provider, mode)
    );

    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      label TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  return db;
}
