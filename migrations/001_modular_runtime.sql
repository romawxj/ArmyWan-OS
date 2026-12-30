-- ArmyWan modular runtime schema, migration 1.
-- State and audit indexes live here; binaries live in local asset/delivery dirs.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  owner TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id),
  title TEXT NOT NULL,
  product_id TEXT NOT NULL,
  account_ref TEXT,
  status TEXT NOT NULL CHECK (status IN ('created','running','paused','waiting_approval','completed','failed','blocked','cancelled')),
  plan_hash TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  type TEXT NOT NULL,
  pool TEXT NOT NULL,
  handler TEXT,
  owner_role TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','waiting_approval','ready','running','retry_wait','succeeded','failed','blocked','cancelled')),
  priority INTEGER NOT NULL DEFAULT 50,
  inputs_json TEXT NOT NULL DEFAULT '{}',
  outputs_json TEXT,
  error_json TEXT,
  allowed_models_json TEXT NOT NULL DEFAULT '[]',
  allowed_tools_json TEXT NOT NULL DEFAULT '[]',
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  approval_required INTEGER NOT NULL DEFAULT 0 CHECK (approval_required IN (0,1)),
  approval_action TEXT,
  retry_policy_json TEXT NOT NULL DEFAULT '{}',
  timeout_ms INTEGER NOT NULL DEFAULT 30000,
  cache_policy_json TEXT NOT NULL DEFAULT '{}',
  cache_key TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  requires_flag TEXT,
  cost_expected_micros INTEGER NOT NULL DEFAULT 0,
  production INTEGER NOT NULL DEFAULT 0 CHECK (production IN (0,1)),
  effects_json TEXT NOT NULL DEFAULT '[]',
  requires_product_scope INTEGER NOT NULL DEFAULT 0,
  requires_account_scope INTEGER NOT NULL DEFAULT 0,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  not_before TEXT,
  started_at TEXT,
  finished_at TEXT,
  PRIMARY KEY (case_id, node_id)
);

CREATE TABLE IF NOT EXISTS dependencies (
  case_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  depends_on TEXT NOT NULL,
  PRIMARY KEY (case_id, node_id, depends_on),
  FOREIGN KEY (case_id, node_id) REFERENCES nodes(case_id, node_id) ON DELETE CASCADE,
  FOREIGN KEY (case_id, depends_on) REFERENCES nodes(case_id, node_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','denied')),
  revision INTEGER NOT NULL DEFAULT 1,
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT,
  note TEXT,
  UNIQUE (case_id, node_id, action, revision),
  FOREIGN KEY (case_id, node_id) REFERENCES nodes(case_id, node_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  error_code TEXT,
  FOREIGN KEY (case_id, node_id) REFERENCES nodes(case_id, node_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS effects (
  idempotency_key TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','done','failed','unknown')),
  output_json TEXT,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key TEXT NOT NULL UNIQUE,
  case_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  status TEXT NOT NULL,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key TEXT NOT NULL UNIQUE,
  case_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_states (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  account_ref TEXT,
  platform TEXT NOT NULL,
  state TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cost_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key TEXT NOT NULL UNIQUE,
  case_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  cost_micros INTEGER NOT NULL CHECK (cost_micros >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS content_cache (
  cache_key TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  output_json TEXT NOT NULL,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS assets (
  asset_id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  path TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  source TEXT NOT NULL,
  license TEXT NOT NULL,
  model TEXT,
  prompt_version TEXT,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('preview','master','derived','document')),
  parent_asset_id TEXT,
  variant_id TEXT,
  change_reason TEXT,
  parameters_json TEXT,
  review_status TEXT NOT NULL,
  replaces TEXT,
  UNIQUE (case_id, path)
);

CREATE TABLE IF NOT EXISTS deliverables (
  package_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  path TEXT NOT NULL,
  role TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (package_id, path)
);

CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  at TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL,
  node_id TEXT,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pool_state (
  pool_name TEXT PRIMARY KEY,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  opened_until TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nodes_case_status ON nodes(case_id, status, priority, position);
CREATE INDEX IF NOT EXISTS idx_events_case ON events(case_id, seq);
CREATE INDEX IF NOT EXISTS idx_attempts_node ON attempts(case_id, node_id, attempt_no);
CREATE INDEX IF NOT EXISTS idx_approvals_case ON approvals(case_id, node_id, status);
CREATE INDEX IF NOT EXISTS idx_assets_case ON assets(case_id, asset_id);
