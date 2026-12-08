-- A closed budget's compensating offsets are based on the historical ledger.
-- Serialise material ledger writes with confirmation on the owner's row.
CREATE FUNCTION guard_budget_history(owner_id UUID, movement_date TIMESTAMPTZ, funding_period DATE)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  -- Create a real PostgreSQL row version, without changing domain metadata.
  -- A close already evaluating an older snapshot retries on this write, rather
  -- than acquiring a lock on an unchanged row and using its stale snapshot.
  UPDATE users SET updated_at = updated_at WHERE id = owner_id;
  IF NOT FOUND THEN RETURN; END IF;

  IF EXISTS (
    SELECT 1 FROM budget_month_closes
      WHERE user_id = owner_id AND (
        (movement_date IS NOT NULL AND cutoff > movement_date)
        OR (funding_period IS NOT NULL AND month >= to_char(funding_period, 'YYYY-MM'))
      )
  ) THEN
    RAISE EXCEPTION 'El movimiento o fondeo pertenece a un período ya cerrado.'
      USING ERRCODE = '23514', CONSTRAINT = 'budget_month_close_history_guard';
  END IF;
END;
$$;

CREATE FUNCTION guard_closed_budget_movement()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Notes/labels alone do not change money, dates, currency, or ownership.
    IF (to_jsonb(OLD) - ARRAY['notes', 'description', 'updated_at']) =
       (to_jsonb(NEW) - ARRAY['notes', 'description', 'updated_at']) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM guard_budget_history(OLD.user_id, OLD.occurred_at, NULL);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'INSERT' OR OLD.user_id <> NEW.user_id OR OLD.occurred_at <> NEW.occurred_at THEN
    PERFORM guard_budget_history(NEW.user_id, NEW.occurred_at, NULL);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_closed_budget_movement_trigger
BEFORE INSERT OR UPDATE OR DELETE ON movements
FOR EACH ROW EXECUTE FUNCTION guard_closed_budget_movement();

CREATE FUNCTION guard_closed_budget_funding()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  owner_id UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT user_id INTO owner_id FROM buckets WHERE id = OLD.bucket_id;
    IF FOUND THEN PERFORM guard_budget_history(owner_id, NULL, OLD.period_start); END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'INSERT' OR OLD.bucket_id <> NEW.bucket_id OR OLD.period_start <> NEW.period_start THEN
    SELECT user_id INTO owner_id FROM buckets WHERE id = NEW.bucket_id;
    IF FOUND THEN PERFORM guard_budget_history(owner_id, NULL, NEW.period_start); END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_closed_budget_funding_trigger
BEFORE INSERT OR UPDATE OR DELETE ON bucket_periods
FOR EACH ROW EXECUTE FUNCTION guard_closed_budget_funding();

-- A cascading delete cannot identify the owner from a bucket that's gone.
-- Check the earliest period while the parent and its owner still exist.
CREATE FUNCTION guard_closed_budget_bucket_delete()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  first_funding DATE;
BEGIN
  SELECT min(period_start) INTO first_funding FROM bucket_periods WHERE bucket_id = OLD.id;
  IF first_funding IS NOT NULL THEN
    PERFORM guard_budget_history(OLD.user_id, NULL, first_funding);
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER guard_closed_budget_bucket_delete_trigger
BEFORE DELETE ON buckets
FOR EACH ROW EXECUTE FUNCTION guard_closed_budget_bucket_delete();
