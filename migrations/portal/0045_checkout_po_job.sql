-- Aaron, 2026-12-01: "Shipping will need to assign the parts being checked out to a PO number or a
-- job number." A take-out by hand carries one of the two (scrap is the one exception).
ALTER TABLE stock_moves ADD COLUMN po_number TEXT;
ALTER TABLE stock_moves ADD COLUMN job_number TEXT;
