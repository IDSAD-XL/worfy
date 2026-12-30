-- The causes the server looks for itself (worfy-insights ticket 09). Every `day` is a day by UTC, every time an ISO time.

-- What a model is asked about: one row for an error, of the newest build that had it. The log lines stay in the Report.
CREATE TABLE diagnose_jobs (
  fingerprint TEXT NOT NULL PRIMARY KEY,
  build INTEGER,
  -- The Report with the lines of the log, and its day.
  install TEXT NOT NULL,
  report TEXT NOT NULL,
  day TEXT NOT NULL,
  -- 'ask': the larger model is to be asked. 'again': it found nothing, and the error has to come on another day first.
  -- 'ask-weak': it did, and the smaller model is to be asked. 'ended': nobody is asked about this build any more.
  step TEXT NOT NULL DEFAULT 'ask' CHECK (step IN ('ask', 'again', 'ask-weak', 'ended')),
  -- The time of the next try, and how many there were in this step.
  after TEXT NOT NULL DEFAULT '',
  tries INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- One row for each call of a model. It is written before the call with the most it can cost, and gets the real price with
-- the answer; without an answer the first number stays. A dollar is 1 000 000 microdollars.
CREATE TABLE spend (
  day TEXT NOT NULL,
  id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  model TEXT NOT NULL,
  microdollars INTEGER NOT NULL,
  -- 'cause', 'not found', 'quotes rejected' (it quoted what is not there), 'no answer' (it did not come to an end),
  -- 'refused' (it cost nothing), or 'asked' while nothing came back.
  result TEXT NOT NULL DEFAULT 'asked',
  PRIMARY KEY (day, id)
) WITHOUT ROWID;

-- Every Report asks which of its errors have a Diagnosis already.
CREATE INDEX diagnoses_fingerprint ON diagnoses (fingerprint);

-- `times` is now how often an error came, also of one that has its issue. An error goes behind the others only when GitHub has
-- refused it three times: takeJob in src/store.ts sorts by the same words.
DROP INDEX issue_jobs_new;
CREATE INDEX issue_jobs_new ON issue_jobs (tries > 2, times DESC, fingerprint) WHERE times > 0;

-- Other names in `settings`: `diagnose_failed`, the time Anthropic first refused the key or was at a limit of money;
-- `diagnose_pause`, the time before which no model is asked. `diagnosis` stays 'off' until the owner switches it (README.md).
