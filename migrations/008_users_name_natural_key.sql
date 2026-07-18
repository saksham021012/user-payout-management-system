-- users.name doubles as the external/natural key from the reference data
-- (e.g. "john_doe") — sale ingestion upserts on it.
ALTER TABLE users ALTER COLUMN name SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_name_key UNIQUE (name);
