-- =====================================================================
-- schema.sql — the shape of our data.
-- Four tables: users, drivers, rides, ratings.
-- "IF NOT EXISTS" makes this safe to run on every server start.
-- =====================================================================

-- Everyone who can log in. Passengers and admins are just users with a role.
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,          -- never store plain passwords
  role          TEXT NOT NULL CHECK (role IN ('passenger', 'driver', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Extra information that only drivers have (one row per driver user).
CREATE TABLE IF NOT EXISTS drivers (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vehicle_no TEXT NOT NULL,
  is_online  BOOLEAN NOT NULL DEFAULT FALSE,
  lat        DOUBLE PRECISION NOT NULL,   -- driver's last known position
  lng        DOUBLE PRECISION NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per ride request. The "status" column is the ride's state machine:
--   requested -> accepted -> in_progress -> completed
--   requested / accepted -> cancelled
CREATE TABLE IF NOT EXISTS rides (
  id            SERIAL PRIMARY KEY,
  passenger_id  INTEGER NOT NULL REFERENCES users(id),
  driver_id     INTEGER REFERENCES users(id),           -- NULL until a driver accepts
  pickup_label  TEXT NOT NULL,
  pickup_lat    DOUBLE PRECISION NOT NULL,
  pickup_lng    DOUBLE PRECISION NOT NULL,
  drop_label    TEXT NOT NULL,
  drop_lat      DOUBLE PRECISION NOT NULL,
  drop_lng      DOUBLE PRECISION NOT NULL,
  status        TEXT NOT NULL DEFAULT 'requested'
                CHECK (status IN ('requested', 'accepted', 'in_progress', 'completed', 'cancelled')),
  requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at   TIMESTAMPTZ,
  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  cancelled_at  TIMESTAMPTZ,
  -- A ride that has a driver must really have one, and vice versa.
  CHECK ((status = 'requested') = (driver_id IS NULL) OR status = 'cancelled')
);

-- ---------------------------------------------------------------------
-- DUPLICATE-BOOKING PROTECTION (enforced by the database itself)
-- A "partial unique index" only applies to rows matching the WHERE clause.
-- So: a passenger may have many rides in history, but at most ONE active ride.
-- Even if the application code had a bug, Postgres would reject a second one.
-- ---------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS one_active_ride_per_passenger
  ON rides (passenger_id)
  WHERE status IN ('requested', 'accepted', 'in_progress');

-- Same idea for drivers: a driver can be on at most one active ride.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_ride_per_driver
  ON rides (driver_id)
  WHERE status IN ('accepted', 'in_progress');

-- Speeds up the most common lookup: "show me all open requests".
CREATE INDEX IF NOT EXISTS rides_status_idx ON rides (status);

-- A passenger rates the driver once per completed ride.
CREATE TABLE IF NOT EXISTS ratings (
  id           SERIAL PRIMARY KEY,
  ride_id      INTEGER NOT NULL UNIQUE REFERENCES rides(id),  -- UNIQUE = only one rating per ride
  passenger_id INTEGER NOT NULL REFERENCES users(id),
  driver_id    INTEGER NOT NULL REFERENCES users(id),
  score        INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment      TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Version 2 additions (safe to run on an existing database)
-- ---------------------------------------------------------------------

-- Admins can deactivate accounts; deactivated users cannot log in.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

-- Campus quick-pick places, managed by admins instead of hard-coded in the frontend.
CREATE TABLE IF NOT EXISTS places (
  id         SERIAL PRIMARY KEY,
  label      TEXT NOT NULL UNIQUE,
  lat        DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng        DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Speed up "my ride history" for passengers and drivers.
CREATE INDEX IF NOT EXISTS rides_passenger_idx ON rides (passenger_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS rides_driver_idx ON rides (driver_id, requested_at DESC);
