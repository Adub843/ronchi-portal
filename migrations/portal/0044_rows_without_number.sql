-- The oldest manuals (machines to about 2975) list parts by drawing and item only: "TAV. PD 0401,
-- item 5, Nut M12", with no Ronchi part number. Such a row keeps code '' and its names sit on the
-- row itself (names of numbered parts stay in catalog_parts).
ALTER TABLE catalog_rows ADD COLUMN name_en TEXT;
ALTER TABLE catalog_rows ADD COLUMN name_it TEXT;
