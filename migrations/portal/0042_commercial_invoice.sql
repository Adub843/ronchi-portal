-- Commercial invoice for a shipment that crosses a border (Aaron approved the shipping plan 2026-11-30: S6).
-- One row per shipment: the terms and, per packing line, the tariff (HS) code, country of origin and
-- value each. The values are money: only people with partsorders.prices are sent them or may change them.
CREATE TABLE shipment_customs (
  shipment_id  TEXT PRIMARY KEY REFERENCES shipments(id),
  incoterm     TEXT,                -- EXW, FCA, DAP ...
  reason       TEXT,                -- sale | repair | samples | return | warranty
  lines        TEXT NOT NULL,       -- JSON: [{ line_id, hs_code, origin, unit_value }]
  updated_at   TEXT NOT NULL,
  updated_by   TEXT REFERENCES users(id)
);
