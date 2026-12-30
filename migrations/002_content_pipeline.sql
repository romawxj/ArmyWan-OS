-- Versioned content baseline and immutable variants.  Binary bytes remain in
-- the local delivery directory; this store holds lineage and review state.
CREATE TABLE IF NOT EXISTS content_baselines (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  title TEXT NOT NULL,
  brief_json TEXT NOT NULL,
  knowledge_snapshot TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS variants (
  id TEXT PRIMARY KEY,
  baseline_id TEXT NOT NULL REFERENCES content_baselines(id),
  parent_variant_id TEXT REFERENCES variants(id),
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('draft','preview','derived','document','master')),
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  change_reason TEXT NOT NULL,
  changed_fields_json TEXT NOT NULL DEFAULT '[]',
  model TEXT,
  parameters_json TEXT NOT NULL DEFAULT '{}',
  review_status TEXT NOT NULL CHECK (review_status IN ('draft','pending_review','approved','rejected','superseded')),
  replaces TEXT REFERENCES variants(id),
  created_at TEXT NOT NULL,
  UNIQUE (baseline_id, kind, version)
);

CREATE TABLE IF NOT EXISTS variant_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variant_id TEXT NOT NULL REFERENCES variants(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
  reviewer TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
