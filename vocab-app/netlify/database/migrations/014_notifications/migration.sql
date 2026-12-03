-- 📣 Messages the owner sends from the control panel to everybody (or a group): shown once to each learner when the site opens.
CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  audience TEXT NOT NULL DEFAULT 'all',
  created_at TEXT NOT NULL,
  expires_at TEXT
);
