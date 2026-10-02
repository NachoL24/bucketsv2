-- Invariante del ledger marcado: reserve_delta y reserve_currency van juntas
-- (ambas null = movimiento sin marca; ambas non-null = marcado).
ALTER TABLE "movements" ADD CONSTRAINT "reserve_fields_paired" CHECK (
  (reserve_delta IS NULL) = (reserve_currency IS NULL)
);

-- La cotización de referencia divide estimados: nunca 0 ni negativa.
ALTER TABLE "users" ADD CONSTRAINT "fx_rate_usd_ars_positive" CHECK (
  fx_rate_usd_ars IS NULL OR fx_rate_usd_ars > 0
);
