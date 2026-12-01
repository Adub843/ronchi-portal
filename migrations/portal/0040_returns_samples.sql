-- Returns (RMA) and customer samples (Aaron approved the shipping plan 2026-11-30: S2 and S3).
-- A customer return gets an RMA number, the reason, the shipment it came from, and what was decided
-- after inspection. A samples delivery says where the bottles and caps are kept and when they must be
-- returned or disposed of. All on the delivery itself: no new tables.
ALTER TABLE shipments ADD COLUMN rma_number TEXT;        -- RMA-2026-0007, given when the delivery is a customer return
ALTER TABLE shipments ADD COLUMN return_reason TEXT;     -- why the customer sent it back, as typed
ALTER TABLE shipments ADD COLUMN return_of TEXT;         -- the number of the shipment it went out on (SH-2026-0042), as typed
ALTER TABLE shipments ADD COLUMN return_outcome TEXT;    -- inspected | repair | replace | credit
ALTER TABLE shipments ADD COLUMN sample_location TEXT;   -- where the sample bottles and caps are stored
ALTER TABLE shipments ADD COLUMN sample_due TEXT;        -- YYYY-MM-DD: return or dispose by
ALTER TABLE shipments ADD COLUMN sample_done TEXT;       -- returned | disposed
CREATE UNIQUE INDEX shipments_rma ON shipments(rma_number) WHERE rma_number IS NOT NULL;
