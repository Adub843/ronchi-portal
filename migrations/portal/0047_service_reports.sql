-- Service reports: the written part of past service reports (what was asked, what was done, what
-- is left to do), read from the Service Report sheet of the workbooks kept in SharePoint. Shown on
-- the machine's page inside Service history (routes/machines.ts). No hours, expenses or amounts
-- are kept here, and names of people and customers are taken out before the text is sent.
CREATE TABLE service_reports (
  id             TEXT PRIMARY KEY,
  project_no     TEXT,                      -- e.g. 23-0139-W1, ties the report to service_history
  year           INTEGER,
  machines       TEXT NOT NULL DEFAULT '',  -- same form as service_history.machines: " 4005 4010 "
  requested      TEXT NOT NULL DEFAULT '',
  performed      TEXT NOT NULL DEFAULT '',
  follow_up      TEXT NOT NULL DEFAULT '',
  sharepoint_url TEXT NOT NULL UNIQUE,      -- the workbook file
  created_at     TEXT NOT NULL
);
CREATE INDEX service_reports_project ON service_reports(project_no);
