-- Gasto compartido: almacena quién comparte el gasto y el remanente que el usuario
-- puede recuperar. Ambas columnas son nullable: solo se setean en gastos compartidos.
-- shared_with  — etiqueta libre (con quién se comparte, texto libre).
-- a_recuperar  — total - userShare, en moneda de la cuenta (NUMERIC(18,4)).

ALTER TABLE "movements"
  ADD COLUMN IF NOT EXISTS "shared_with"   TEXT,
  ADD COLUMN IF NOT EXISTS "a_recuperar"   DECIMAL(18,4);
