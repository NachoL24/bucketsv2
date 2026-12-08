-- Keep the original reset migration immutable when upgrading existing installations.
CREATE OR REPLACE FUNCTION guard_closed_budget_bucket_delete()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  first_funding DATE;
BEGIN
  -- Even current-month-only funding can back a persisted reset adjustment.
  IF EXISTS (
    SELECT 1 FROM budget_resets
    WHERE user_id = OLD.user_id AND snapshot->'envelopeIds' ? OLD.id::TEXT
  ) THEN
    RAISE EXCEPTION 'No se puede borrar un sobre incluido en un reinicio.'
      USING ERRCODE = '23514', CONSTRAINT = 'budget_reset_history_guard';
  END IF;
  SELECT min(period_start) INTO first_funding FROM bucket_periods WHERE bucket_id = OLD.id;
  IF first_funding IS NOT NULL THEN
    PERFORM guard_budget_history(OLD.user_id, NULL, first_funding);
    PERFORM guard_budget_reset_envelopes(OLD.user_id, NULL, first_funding, ARRAY[OLD.id::TEXT]);
  END IF;
  RETURN OLD;
END;
$$;
