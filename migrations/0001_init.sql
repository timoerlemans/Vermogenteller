-- Elke administratie hoort bij één gebruiker. Bedragen staan in centen, datums als YYYY-MM-DD.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE ledgers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  rhythm TEXT NOT NULL CHECK (rhythm IN ('month', 'week')),
  chart TEXT NOT NULL CHECK (chart IN ('line', 'bar')),
  include_debt_return INTEGER NOT NULL CHECK (include_debt_return IN (0, 1)),
  milestone_step INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE assets (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('savings', 'investment', 'property', 'mortgage', 'other', 'debt')),
  availability TEXT CHECK (availability IN ('direct', 'convertible', 'locked')),
  closed_on TEXT,
  color TEXT,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE measurements (
  user_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  date TEXT NOT NULL,
  cents INTEGER NOT NULL,
  PRIMARY KEY (user_id, asset_id, date),
  FOREIGN KEY (user_id, asset_id) REFERENCES assets(user_id, id) ON DELETE CASCADE
);

CREATE TABLE contributions (
  user_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  cents INTEGER NOT NULL,
  PRIMARY KEY (user_id, asset_id, to_date),
  FOREIGN KEY (user_id, asset_id) REFERENCES assets(user_id, id) ON DELETE CASCADE
);

CREATE TABLE notes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);

CREATE TABLE goals (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  cents INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE goal_assets (
  user_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (user_id, goal_id, asset_id),
  FOREIGN KEY (user_id, goal_id) REFERENCES goals(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, asset_id) REFERENCES assets(user_id, id) ON DELETE CASCADE
);

-- Een opslagbatch begint met een rij hierin; klopt de revisie niet, dan faalt de CHECK en rolt de batch terug.
CREATE TABLE revision_guard (
  user_id TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok = 1)
);
