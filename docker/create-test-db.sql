-- Runs once, the first time the database container starts.
-- Tests wipe their database clean, so they get their own one instead of the main one.
CREATE DATABASE campus_mobility_test OWNER campus;
