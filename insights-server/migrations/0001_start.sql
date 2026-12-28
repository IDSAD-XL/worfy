-- The database of the insights server (worfy-insights ticket 04). Every `day` is a day by UTC, 'YYYY-MM-DD'.
--
-- The Free plan of D1 takes 100 000 written rows a day for the whole account, and an index costs one more
-- row for every row written. WITHOUT ROWID keeps a table and its primary key in one tree, so such a table
-- costs one row per write; the only index of its own is the one that finds an installation by its token.

-- An installation of worfy. known = 0 is the quarantine: its data is kept, but it counts for nothing until
-- the owner sets known = 1 by hand (README.md).
CREATE TABLE installs (
  id TEXT NOT NULL PRIMARY KEY,
  -- SHA-256 of the token in hex. The token itself is only in the answer to the registration.
  token_hash TEXT NOT NULL UNIQUE,
  known INTEGER NOT NULL DEFAULT 0 CHECK (known IN (0, 1)),
  platform TEXT NOT NULL,
  created TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  last_build INTEGER,
  -- Who looks for the cause of its errors (tickets 06 and 09). Nobody reads it yet: the server answers 'off'.
  diagnosis TEXT NOT NULL DEFAULT 'off' CHECK (diagnosis IN ('local', 'server', 'off'))
) WITHOUT ROWID;

-- What an installation has sent on a day. The row with install = 'register' counts the new installations
-- of the day, of everybody together.
CREATE TABLE limits (
  install TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (install, day)
) WITHOUT ROWID;

-- The Reports as they came. An installation names its Reports itself, so the key holds both ids: one
-- installation cannot take the id of a Report of another.
CREATE TABLE reports (
  install TEXT NOT NULL,
  id TEXT NOT NULL,
  day TEXT NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (install, id)
) WITHOUT ROWID;

-- An error, one row for all installations. first_report is the Report that brought it: to that Report the
-- answer is 'new', also when it is sent again; to every other one it is 'known'. It stays when the text changes.
-- known = 0: all of the row is from installations in the quarantine. The first Report of a known installation with
-- this error puts its own text, builds and days there; after that the quarantine changes nothing in the row.
CREATE TABLE groups (
  fingerprint TEXT NOT NULL PRIMARY KEY,
  rules INTEGER NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  template TEXT NOT NULL,
  first_build INTEGER,
  last_build INTEGER,
  first_day TEXT NOT NULL,
  last_day TEXT NOT NULL,
  first_report TEXT NOT NULL,
  known INTEGER NOT NULL CHECK (known IN (0, 1))
) WITHOUT ROWID;

CREATE TABLE group_days (
  fingerprint TEXT NOT NULL,
  install TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (fingerprint, install, day)
) WITHOUT ROWID;

CREATE TABLE usage_days (
  feature TEXT NOT NULL,
  install TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (feature, install, day)
) WITHOUT ROWID;

CREATE TABLE code_days (
  install TEXT NOT NULL,
  day TEXT NOT NULL,
  added_code INTEGER NOT NULL,
  added_tests INTEGER NOT NULL,
  added_docs INTEGER NOT NULL,
  deleted_code INTEGER NOT NULL,
  deleted_tests INTEGER NOT NULL,
  deleted_docs INTEGER NOT NULL,
  branches INTEGER NOT NULL,
  tickets INTEGER NOT NULL,
  PRIMARY KEY (install, day)
) WITHOUT ROWID;

-- day is the day the server got it: a Diagnosis carries none.
CREATE TABLE diagnoses (
  install TEXT NOT NULL,
  id TEXT NOT NULL,
  day TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (install, id)
) WITHOUT ROWID;

-- What the owner switches by hand (README.md). stop = '1' tells every worfy to send nothing until its next build.
CREATE TABLE settings (
  name TEXT NOT NULL PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

INSERT INTO settings (name, value) VALUES ('stop', '0');
