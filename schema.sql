PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  filename TEXT NOT NULL UNIQUE,
  r2_key TEXT NOT NULL,
  width REAL NOT NULL DEFAULT 1,
  height REAL NOT NULL DEFAULT 1,
  content_type TEXT NOT NULL DEFAULT 'image/png',
  file_size INTEGER NOT NULL DEFAULT 0,
  framing_json TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS item_tags (
  item_id INTEGER NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (item_id, tag),
  FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS item_colors (
  item_id INTEGER NOT NULL,
  color TEXT NOT NULL,
  PRIMARY KEY (item_id, color),
  FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_items_size ON items(width, height);
CREATE INDEX IF NOT EXISTS idx_items_name ON items(name);
CREATE INDEX IF NOT EXISTS idx_item_tags_tag ON item_tags(tag);
CREATE INDEX IF NOT EXISTS idx_item_colors_color ON item_colors(color);

CREATE TABLE IF NOT EXISTS setups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  grid_cols INTEGER NOT NULL DEFAULT 8,
  grid_rows INTEGER NOT NULL DEFAULT 5,
  boxes_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scenes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setup_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  background TEXT NOT NULL DEFAULT '#000000',
  placements_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (setup_id) REFERENCES setups(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scenes_setup_id ON scenes(setup_id);
