-- All times are UTC milliseconds. All money is whole cents.
-- STRICT makes SQLite refuse a decimal or text in a whole-number column.

CREATE TABLE IF NOT EXISTS settings (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1))
) STRICT;
INSERT OR IGNORE INTO settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS products (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  price_cents    INTEGER NOT NULL CHECK (price_cents > 0),
  cost_cents     INTEGER CHECK (cost_cents >= 0),
  stock          INTEGER NOT NULL CHECK (stock >= 0),
  units_sold_30d INTEGER NOT NULL CHECK (units_sold_30d >= 0),
  last_sold_at   INTEGER,
  version        INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE IF NOT EXISTS orders (
  id             TEXT PRIMARY KEY,
  total_cents    INTEGER NOT NULL CHECK (total_cents > 0),
  refunded_cents INTEGER NOT NULL DEFAULT 0 CHECK (refunded_cents BETWEEN 0 AND total_cents),
  version        INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE IF NOT EXISTS actions (
  id              TEXT PRIMARY KEY,
  agent_id        TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('discount', 'price_change', 'refund')),
  reason          TEXT NOT NULL,
  payload_json    TEXT NOT NULL,
  payload_hash    TEXT NOT NULL,
  decision        TEXT CHECK (decision IN ('BLOCK', 'APPROVAL', 'ALLOW')),
  rules_json      TEXT NOT NULL,
  preview_json    TEXT NOT NULL,
  safer_json      TEXT NOT NULL,
  state           TEXT NOT NULL CHECK (state IN
    ('blocked', 'pending', 'executed', 'rejected', 'expired', 'stale', 'undone', 'failed')),
  old_price_cents INTEGER,
  created_at      INTEGER NOT NULL,
  executed_at     INTEGER,
  UNIQUE (agent_id, idempotency_key)
) STRICT;
CREATE INDEX IF NOT EXISTS actions_by_agent ON actions (agent_id, created_at);

CREATE TABLE IF NOT EXISTS discounts (
  id         TEXT PRIMARY KEY,
  action_id  TEXT NOT NULL UNIQUE REFERENCES actions (id),
  bps        INTEGER NOT NULL CHECK (bps BETWEEN 1 AND 10000),
  max_units  INTEGER CHECK (max_units > 0),
  starts_at  INTEGER NOT NULL,
  ends_at    INTEGER,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  version    INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE IF NOT EXISTS discount_products (
  discount_id TEXT NOT NULL REFERENCES discounts (id),
  product_id  TEXT NOT NULL REFERENCES products (id),
  PRIMARY KEY (discount_id, product_id)
) STRICT;

CREATE TABLE IF NOT EXISTS approvals (
  id             TEXT PRIMARY KEY,
  action_id      TEXT NOT NULL REFERENCES actions (id),
  payload_hash   TEXT NOT NULL,
  versions_json  TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  expires_at     INTEGER NOT NULL,
  used_at        INTEGER
) STRICT;
-- An action has at most one approval that can still be used.
CREATE UNIQUE INDEX IF NOT EXISTS one_open_approval ON approvals (action_id) WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS price_history (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id      TEXT NOT NULL REFERENCES products (id),
  old_price_cents INTEGER NOT NULL,
  new_price_cents INTEGER NOT NULL,
  changed_at      INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS ledger (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  action_id    TEXT NOT NULL REFERENCES actions (id),
  kind         TEXT NOT NULL CHECK (kind IN ('discount', 'refund')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  created_at   INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  action_id   TEXT REFERENCES actions (id),
  event       TEXT NOT NULL,
  actor       TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at  INTEGER NOT NULL
) STRICT;

-- The database does these itself, so no code path can forget them.

CREATE TRIGGER IF NOT EXISTS products_version AFTER UPDATE ON products WHEN NEW.version = OLD.version
BEGIN UPDATE products SET version = OLD.version + 1 WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS orders_version AFTER UPDATE ON orders WHEN NEW.version = OLD.version
BEGIN UPDATE orders SET version = OLD.version + 1 WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS discounts_version AFTER UPDATE ON discounts WHEN NEW.version = OLD.version
BEGIN UPDATE discounts SET version = OLD.version + 1 WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit
BEGIN SELECT RAISE(ABORT, 'audit rows cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit
BEGIN SELECT RAISE(ABORT, 'audit rows cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger rows cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger rows cannot be deleted'); END;
