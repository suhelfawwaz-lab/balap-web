CREATE TABLE app.race_rooms (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  seed integer NOT NULL,
  laps integer NOT NULL DEFAULT 3,
  status text NOT NULL DEFAULT 'lobby',
  host_id uuid NOT NULL,
  start_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app.race_players (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL,
  name text NOT NULL,
  color integer NOT NULL DEFAULT 0,
  token text NOT NULL,
  ready boolean NOT NULL DEFAULT false,
  z integer NOT NULL DEFAULT 0,
  x integer NOT NULL DEFAULT 0,
  speed integer NOT NULL DEFAULT 0,
  nitro integer NOT NULL DEFAULT 1000,
  lap integer NOT NULL DEFAULT 0,
  place integer,
  elapsed_ms integer,
  finished_at timestamptz,
  last_seen timestamptz NOT NULL DEFAULT now(),
  joined_at timestamptz NOT NULL DEFAULT now(),
  is_gone boolean NOT NULL DEFAULT false
);
CREATE INDEX race_players_room_idx ON app.race_players (room_id);
