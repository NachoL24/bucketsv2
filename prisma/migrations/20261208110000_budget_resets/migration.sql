CREATE TABLE "budget_resets" (
    "user_id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "cutoff" TIMESTAMPTZ NOT NULL,
    "currency" "Currency" NOT NULL,
    "format_version" INTEGER NOT NULL,
    "preview_hash" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "confirmed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budget_resets_pkey" PRIMARY KEY ("user_id", "month"),
    CONSTRAINT "budget_resets_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "budget_resets_version_check" CHECK ("format_version" > 0),
    CONSTRAINT "budget_resets_hash_check" CHECK ("preview_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "budget_resets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- A restart only anchors the envelopes it actually covers. Unrelated cash
-- movements and protected envelopes are not made historical by this cutoff.
CREATE FUNCTION guard_budget_reset_envelopes(owner_id UUID, movement_date TIMESTAMPTZ, funding_period DATE, envelope_ids TEXT[])
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM budget_resets
    WHERE user_id = owner_id AND snapshot->'envelopeIds' ?| array_remove(envelope_ids, NULL)
      AND (
        (movement_date IS NOT NULL AND movement_date < cutoff)
        OR (funding_period IS NOT NULL AND to_char(funding_period, 'YYYY-MM') < month)
      )
  ) THEN
    RAISE EXCEPTION 'El movimiento o fondeo es anterior al reinicio de este sobre. Registrá el ajuste después del reinicio.'
      USING ERRCODE = '23514', CONSTRAINT = 'budget_reset_history_guard';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION guard_closed_budget_movement()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(OLD) - ARRAY['notes', 'description', 'updated_at']) =
       (to_jsonb(NEW) - ARRAY['notes', 'description', 'updated_at']) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM guard_budget_history(OLD.user_id, OLD.occurred_at, NULL);
    PERFORM guard_budget_reset_envelopes(OLD.user_id, OLD.occurred_at, NULL,
      ARRAY[OLD.bucket_id::TEXT, OLD.bucket_from_id::TEXT, OLD.bucket_to_id::TEXT]);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'INSERT' OR OLD.user_id <> NEW.user_id OR OLD.occurred_at <> NEW.occurred_at THEN
    PERFORM guard_budget_history(NEW.user_id, NEW.occurred_at, NULL);
  END IF;
  -- Changing the category itself can enter a reset envelope at the same date.
  PERFORM guard_budget_reset_envelopes(NEW.user_id, NEW.occurred_at, NULL,
    ARRAY[NEW.bucket_id::TEXT, NEW.bucket_from_id::TEXT, NEW.bucket_to_id::TEXT]);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_closed_budget_funding()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  owner_id UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT user_id INTO owner_id FROM buckets WHERE id = OLD.bucket_id;
    IF FOUND THEN
      PERFORM guard_budget_history(owner_id, NULL, OLD.period_start);
      PERFORM guard_budget_reset_envelopes(owner_id, NULL, OLD.period_start, ARRAY[OLD.bucket_id::TEXT]);
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'INSERT' OR OLD.bucket_id <> NEW.bucket_id OR OLD.period_start <> NEW.period_start THEN
    SELECT user_id INTO owner_id FROM buckets WHERE id = NEW.bucket_id;
    IF FOUND THEN
      PERFORM guard_budget_history(owner_id, NULL, NEW.period_start);
      PERFORM guard_budget_reset_envelopes(owner_id, NULL, NEW.period_start, ARRAY[NEW.bucket_id::TEXT]);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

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
