-- The issues in the private repository (worfy-insights ticket 07). Every `day` is a day by UTC, every `time` an ISO time.

-- The issue of an error. The row is written before GitHub is asked, with number NULL: a row without a number
-- means that a request went out and its answer is not known, so the next try looks for the issue first.
CREATE TABLE issues (
  fingerprint TEXT NOT NULL PRIMARY KEY,
  number INTEGER,
  -- The day it was made, and the day its numbers were last written.
  created TEXT NOT NULL,
  synced TEXT NOT NULL DEFAULT '',
  -- The day the numbers went into a comment, because a person took the marks out of the text.
  commented TEXT,
  -- What a person wrote behind `Fixed in:` and `Tell users:`, while it holds, and the day it was read.
  fixed_in INTEGER,
  tell_users TEXT,
  fixed_day TEXT,
  -- The error came back: `void` is the build that proved wrong, only a larger one counts again; `back` is the
  -- build it came back in, until the issue says so.
  void INTEGER,
  back INTEGER,
  -- What is wrong with the two lines, and the last thing the issue was told about them.
  problem TEXT,
  told TEXT,
  -- The day since which the issue has to be told one of these; NULL when it was.
  tell_day TEXT,
  -- 1: a person deleted the issue or moved it away. No other is made.
  gone INTEGER NOT NULL DEFAULT 0 CHECK (gone IN (0, 1))
) WITHOUT ROWID;
-- For the reading of the issues, which knows them by their numbers.
CREATE INDEX issues_number ON issues (number);

-- What waits for GitHub, one row for an error; the fingerprint '' stands for the reading of the changed issues.
CREATE TABLE issue_jobs (
  fingerprint TEXT NOT NULL PRIMARY KEY,
  -- The time of the next try: a run that takes a job moves it an hour ahead, and deletes the row when it is done.
  after TEXT NOT NULL DEFAULT '',
  -- How often GitHub has refused it: each time the next try is further away.
  tries INTEGER NOT NULL DEFAULT 0,
  -- 1: a Report came since the job was taken, so its numbers may not be in the issue.
  fresh INTEGER NOT NULL DEFAULT 1 CHECK (fresh IN (0, 1)),
  -- How often an error without an issue came; 0 for every other job.
  times INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
-- The frequent first, those GitHub has refused behind the others. D1 on the Free plan reads 5 million rows a day: a run must not
-- look at everything that waits.
CREATE INDEX issue_jobs_new ON issue_jobs (tries, times DESC, fingerprint) WHERE times > 0;

-- Which installation looks for the cause of an error on a day: one for each error.
CREATE TABLE diagnose_days (
  fingerprint TEXT NOT NULL,
  day TEXT NOT NULL,
  install TEXT NOT NULL,
  PRIMARY KEY (fingerprint, day)
) WITHOUT ROWID;

-- NULL: as `settings` says. Until now the column was 'off' for everybody and nobody read it.
ALTER TABLE installs DROP COLUMN diagnosis;
ALTER TABLE installs ADD COLUMN diagnosis TEXT CHECK (diagnosis IN ('local', 'server', 'off'));
INSERT INTO settings (name, value) VALUES ('diagnosis', 'off');

-- Other names in `settings`: `issues_since`, up to where the issues are read; `github_failed`, the time GitHub first
-- refused the token; `github_pause`, the time before which GitHub is not asked again.
