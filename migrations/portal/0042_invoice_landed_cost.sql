
-- Landed cost of a delivery (S7): what each part really cost once freight, duty and fees are shared
-- out over the lines. All money: read and written only by people with inventory.prices.
CREATE TABLE shipment_costs (
  shipment_id  TEXT PRIMARY KEY REFERENCES shipments(id),
  freight      REAL,                -- US dollars
  duty         REAL,
  fees         REAL,                -- broker and other charges
  lines        TEXT NOT NULL,       -- JSON: [{ line_id, unit_cost }] purchase cost each, before the shared costs
  applied_at   TEXT,                -- when the landed costs were last written to the parts' cost each
  updated_at   TEXT NOT NULL,
  updated_by   TEXT REFERENCES users(id)
);
