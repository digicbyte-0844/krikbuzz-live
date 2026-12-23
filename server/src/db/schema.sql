-- Krikbuzz Live schema. Idempotent: safe to run on every boot.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  team_a            TEXT NOT NULL,
  team_b            TEXT NOT NULL,
  overs_per_innings INTEGER NOT NULL,
  status            TEXT NOT NULL DEFAULT 'live',
  -- Simulator state saved with every ball, so a restart resumes the match.
  sim_state         JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per delivery. (match_id, seq) is the primary key: seq is gap-free and
-- strictly increasing per match, which is what makes reconnect replay simple.
CREATE TABLE IF NOT EXISTS balls (
  match_id          TEXT NOT NULL REFERENCES matches(id),
  seq               INTEGER NOT NULL,
  game              INTEGER NOT NULL,
  innings           INTEGER NOT NULL,
  over_no           INTEGER NOT NULL,
  ball_in_over      INTEGER NOT NULL,
  batting_team      TEXT NOT NULL,
  bowling_team      TEXT NOT NULL,
  batter            TEXT NOT NULL,
  non_striker       TEXT NOT NULL,
  bowler            TEXT NOT NULL,
  bat_runs          INTEGER NOT NULL,
  extras            INTEGER NOT NULL,
  extra_type        TEXT CHECK (extra_type IN ('wide', 'noball')),
  is_legal          BOOLEAN NOT NULL,
  is_wicket         BOOLEAN NOT NULL,
  wicket_kind       TEXT,
  dismissed         TEXT,
  event             TEXT CHECK (event IN ('over_end', 'innings_end', 'game_end')),
  result            TEXT,
  target            INTEGER,
  next_striker      TEXT,
  next_non_striker  TEXT,
  -- Running innings totals AFTER this ball: the scoreboard is correct to the ball
  -- and a replayed ball carries its own score.
  total_runs        INTEGER NOT NULL,
  total_wickets     INTEGER NOT NULL,
  legal_balls       INTEGER NOT NULL,
  commentary        TEXT,
  commentary_source TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_game_idx ON balls (match_id, game, seq);
CREATE INDEX IF NOT EXISTS balls_over_idx ON balls (match_id, innings, over_no);

-- One prediction per fan per over is enforced HERE, not in application code.
CREATE TABLE IF NOT EXISTS predictions (
  id          SERIAL PRIMARY KEY,
  match_id    TEXT NOT NULL REFERENCES matches(id),
  user_id     INTEGER NOT NULL REFERENCES users(id),
  innings     INTEGER NOT NULL,
  over_no     INTEGER NOT NULL,
  bucket      TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored', 'void')),
  points      INTEGER,
  actual_runs INTEGER,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  scored_at   TIMESTAMPTZ,
  CONSTRAINT one_prediction_per_over UNIQUE (match_id, user_id, innings, over_no)
);
CREATE INDEX IF NOT EXISTS predictions_over_idx ON predictions (match_id, innings, over_no);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         SERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  user_name  TEXT NOT NULL,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_match_idx ON chat_messages (match_id, id);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id),
  innings    INTEGER NOT NULL,
  summary    JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, innings)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint     TEXT PRIMARY KEY,
  match_id     TEXT NOT NULL REFERENCES matches(id),
  user_id      INTEGER REFERENCES users(id),
  subscription JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- AI-written commentary lines with {batter} / {bowler} placeholders (ai/lineBank.js)
CREATE TABLE IF NOT EXISTS commentary_lines (
  id         SERIAL PRIMARY KEY,
  kind       TEXT NOT NULL,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
