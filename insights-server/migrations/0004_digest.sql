-- The numbers of a week (worfy-insights ticket 08). Every `day` is a day by UTC, every time an ISO time.

-- What GET /v1/week answers, one row for a week: counting it again replaces the row.
CREATE TABLE weeks (
  -- '2027-W07', by ISO 8601.
  week TEXT NOT NULL PRIMARY KEY,
  counted TEXT NOT NULL,
  -- 1: the schedule has counted it. 0: only a request has, so it is not in the list of the weeks.
  scheduled INTEGER NOT NULL CHECK (scheduled IN (0, 1)),
  -- By digestSchema of src/shared/insights/week.ts.
  json TEXT NOT NULL
) WITHOUT ROWID;

-- code_days has one row for each installation and day with a Report. With the newest build of the day it says who was active, on
-- which build, for as long as the sums are kept: a Report itself stays 90 days only.
ALTER TABLE code_days ADD COLUMN build INTEGER;
UPDATE code_days SET build = sent.build FROM (SELECT install, day, max(json ->> '$.app.build') AS build FROM reports GROUP BY install, day) AS sent
  WHERE sent.install = code_days.install AND sent.day = code_days.day;

-- The last build that had the error on the day, of all Reports about it. On the day of an update the build before it is not blamed on the new one.
ALTER TABLE group_days ADD COLUMN build INTEGER;
UPDATE group_days SET build = sent.build FROM (
    SELECT install, day, error.value ->> 'fingerprint' AS fingerprint, max(error.value ->> 'lastBuild') AS build
    FROM reports CROSS JOIN json_each(reports.json, '$.errors') AS error GROUP BY 1, 2, 3) AS sent
  WHERE sent.fingerprint = group_days.fingerprint AND sent.install = group_days.install AND sent.day = group_days.day;

-- The day the server saw a fixed error again; it stays when the issue was told.
ALTER TABLE issues ADD COLUMN back_day TEXT;
-- Whether the cause in the issue is right, by its labels, and the day this was read.
ALTER TABLE issues ADD COLUMN verdict TEXT CHECK (verdict IN ('right', 'wrong'));
ALTER TABLE issues ADD COLUMN verdict_day TEXT;

-- The errors of a week, without a look at those of 400 days. One written row more for each error of a Report.
CREATE INDEX group_days_day ON group_days (day);

-- Other names in `settings`: `promises`, the last promises.json that could be read; `promises_problem`, why a newer one could not.
