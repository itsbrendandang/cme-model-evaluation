#!/bin/sh
set -eu
export CME_WRITER_PASSWORD="$(cat /run/secrets/db_writer)"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv writer_password CME_WRITER_PASSWORD
CREATE ROLE evidence_writer LOGIN PASSWORD :'writer_password';
REVOKE ALL ON DATABASE evidence FROM PUBLIC;
GRANT CONNECT ON DATABASE evidence TO evidence_writer;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA research;
GRANT USAGE ON SCHEMA research TO evidence_writer;
CREATE TABLE research.review (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  request jsonb NOT NULL,
  schema_version integer NOT NULL CHECK (schema_version = 1)
);
CREATE TABLE research.finding (
  review_id uuid REFERENCES research.review(id),
  source text NOT NULL,
  source_id text NOT NULL,
  record jsonb NOT NULL,
  PRIMARY KEY (review_id,source,source_id)
);
CREATE INDEX finding_source_idx ON research.finding(source,source_id);
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA research TO evidence_writer;
SQL
