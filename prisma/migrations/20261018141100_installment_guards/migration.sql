ALTER TABLE installment_series ADD CONSTRAINT installment_series_valid CHECK (total > 0 AND count BETWEEN 1 AND 120 AND first_number BETWEEN 1 AND count);
ALTER TABLE installments ADD CONSTRAINT installment_valid CHECK (number > 0 AND amount > 0 AND status IN ('planned', 'confirmed', 'cancelled') AND ((status = 'confirmed') = (movement_id IS NOT NULL)));
