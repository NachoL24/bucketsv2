# Buckets — Fase 2 multi-moneda: la marca viaja en el ledger — Design

Fecha: 2026-07-04. Diseñado con el CEO (Nacho) sesión de dogfooding-driven.

Resuelve, en un solo deploy, los issues del tracker de Notion:

- **Sobres multi-moneda — Fase 2 tarjeta** (380704bf…, Aceptada, Alta): conversión diferida al cierre; la moneda de origen sigue al valor a través de `credit_expense`/`credit_payment`.
- **Gasto cross-moneda** (382704bf…, Alta, bloquea): gasto en una moneda contra sobre de otra.
- **Gastos compartidos** (386704bf…, Media, bloquea): split "mi parte" (solo el split; registro de deudores queda para un issue propio).
- **Tipos de gastos** (37e704bf…80c1, Media): UI unifica gasto / gasto con tarjeta y transferencia / cambio de moneda.

## 1. Problema

El sobre guarda su valor en dos lugares: las filas de fondeo (`bucket_periods`, que desde Fase 1 saben de qué moneda vino la plata vía `sourceCurrency` + `indicativeRate`) y el **efecto de los movimientos** (un número en la moneda del sobre, SIN marca de origen). Consecuencias:

1. Un gasto no puede cruzar monedas: `expense` y `credit_expense` exigen `categoria.currency == cuenta/tarjeta.currency`. La compra en USD no entra al sobre ARS (caso testigo: ropa en Uruguay con Visa Galicia USD contra sobre Compras ARS).
2. Cuando el gasto con tarjeta mueve valor de la categoría a la reserva de pago, la marca de origen se pierde: el sobre Súper fondeado con reserva USD entrega "pesos" que nunca existieron, y el pendiente de conversión desaparece de la vista.
3. La pata del bucket está esposada a la pata de la cuenta (`bucketDelta = −amountFrom`; `credit_expense` usa un único `amountTo` para las tres patas). No se puede decir "pagué 100 mil pero mi gasto fueron 60 mil" (gasto compartido con la pareja).

## 2. Decisiones tomadas (forks cerrados con el CEO)

1. **Enfoque B — "la marca viaja en el ledger"** (elegido sobre A "re-source al gastar" y C "sobres hermanos por groupKey"). Todo movimiento de valor lleva marca de moneda; los balances siguen 100% derivados; borrar/editar movimientos sigue gratis. A rompía `movement.delete` y perdía historial; C no resuelve la conversión diferida y fragmenta el concepto de categoría.
2. **Regla de consumo**: gasto en moneda X contra sobre de moneda Y consume primero el slice X del sobre (1:1, sin cotización); el resto descuenta firme con cotización ingresada por el usuario. Si el gasto es en la moneda del sobre y el firme no alcanza (flujo 2), consume slices de reserva a la **cotización de referencia vigente**, congelada en el `fxRate` del movimiento — sin pedirle nada al usuario. **Nunca bloquea**: el sobre puede quedar negativo como con cualquier gasto grande.
3. **Cotización de referencia por usuario** (`User.fxRateUsdArs`, nullable): valúa TODOS los estimados en vivo y pre-carga los formularios. La actualiza el usuario a mano — la app jamás busca cotización sola (principio FX manual de Fase 1 intacto). Los movimientos congelan la cotización usada (`fxRate`). Deprecia el promedio ponderado de `indicativeRate` por fila para display (las filas lo siguen guardando como registro).
4. **Split "mi parte"**: `expense`/`credit_expense` aceptan un monto de bucket distinto del total. Deuda y reserva de pago por el total; el sobre solo por mi parte; la diferencia sale de "Para asignar" y vuelve cuando la pareja reintegra (ingreso normal). Registro de deudores: fuera de alcance.
5. **Todo junto, un solo deploy** (flujos 1+2+3 + transferencia cross-moneda + split + UI unificada).

## 3. Modelo

### Concepto central: slices por moneda

Un sobre tiene un slice **firme** (su propia moneda) y un slice de **reserva** por cada otra moneda. Todo derivado:

- slice firme = Σ filas de fondeo con `sourceCurrency == bucket.currency` + Σ efectos firmes de movimientos (`bucketDelta`).
- slice reserva(X) = Σ filas de fondeo con `sourceCurrency == X` + Σ efectos marcados (`reserveDelta` con `reserveCurrency == X`).
- disponible mostrado = firme + Σ slices × cotización de referencia.

### Schema (migración aditiva, datos viejos intactos)

```prisma
// Movement — pata del bucket desacoplada de la pata de la cuenta:
bucketDelta     Decimal?  // ya existe — pasa a ser SIEMPRE la parte firme, en moneda del sobre
reserveDelta    Decimal?  // NUEVO — delta al slice de reserva (positivo entra, negativo sale)
reserveCurrency Currency? // NUEVO — moneda de ese slice

// User:
fxRateUsdArs    Decimal?  // NUEVO — cotización de referencia (pesos por dólar)
```

Backward compat: donde `reserveDelta` es null los reducers se comportan como hoy; para `credit_expense` viejo sin `bucketDelta`, fallback a `amountTo` (comportamiento actual de `balances.ts`).

### La regla de oro (conservación por slice)

Cuando `credit_expense` mueve valor de la categoría a la reserva de pago, **la reserva recibe exactamente los mismos slices que la categoría entrega**. Si el gasto de $200.000 consumió US$153,85 de la reserva USD del sobre, "Pago Visa" recibe US$153,85 como slice USD — no pesos firmes que no existen. La deuda queda en la moneda de la tarjeta (`amountTo`). Corolarios:

- "Para asignar" **no se mueve ni un centavo al gastar** (el valor cambió de sobre, no de naturaleza).
- El slice extranjero en el bucket de pago ES el pendiente de conversión, visible donde importa.
- El usuario mono-moneda jamás ve un slice: si el sobre entrega firme, viaja firme.

## 4. Cada tipo de movimiento

| Tipo | Cambio |
|------|--------|
| `expense` | + `bucketAmount` opcional ("mi parte" en moneda del gasto, default total) + cotización si cruza moneda. Cuenta −total; sobre: consumo por slices de mi parte. |
| `credit_expense` | Deuda +total (moneda tarjeta, como hoy). Reserva de pago recibe los slices que entrega la categoría por mi parte, MÁS la diferencia del split como firme en moneda tarjeta. Cae la validación "misma moneda". |
| `credit_payment` | Igual, pero el tope "no pagar más de lo reservado" cuenta solo el **firme** de la reserva de pago. |
| `transfer`/`exchange` | Sin cambio de modelo. La UI los unifica: monedas distintas → pide cotización → `exchange`. |
| Conversión sobre bucket de pago | NUEVA variante derivada: `exchange` real entre cuentas + marca de bucket (slice extranjero −X vía `reserveDelta`, firme +X×cotización real vía `bucketDelta`). `convertReservation` (muta filas) queda solo para reservas de fondeo no gastadas. |
| Sacar excedente (bucket pago) | NUEVO: movimiento con una sola pata de bucket (`bucketFromId` = bucket de pago, `bucketDelta` negativo, sin patas de cuenta) — baja el firme y "Para asignar" sube por derivación. Habilitado solo si firme > deuda; tope = firme − deuda. |
| Cubrir faltante (bucket pago) | `bucket_transfer` HACIA el bucket de pago (hoy bloqueado por `assertNotPaymentBucket`), permitido solo hasta cubrir la deuda. |
| `income`, `adjustment`, `bucket_transfer` común | Sin cambios. |

Nota: `bucket.withdraw` existente opera sobre filas de fondeo con tope "lo fondeado este mes"; NO sirve para el bucket de pago (sin filas). El "Sacar excedente" es la misma UX con otra mecánica (movimiento derivado) y otro tope.

## 5. Flujo testigo (el mes de Nacho)

1. Fondea sobre Súper (ARS) reservando US$200 del pozo USD (Fase 1). Disponible estimado $260.000 a ref 1.300.
2. Gasta $200.000 con Visa ARS durante el mes → deuda $200.000; Súper entrega US$153,85 de su slice; "Pago Visa" recibe slice US$153,85. "Para asignar" ARS y USD inmóviles. Sin rojos.
3. Primeros días del mes siguiente: **Convertir** sobre "Pago Visa" (cuenta USD → cuenta ARS, cotización real, ej. 1.350) → slice −US$153,85, firme +$207.700.
4. Paga el resumen $200.000 (ARS contra ARS, siempre).
5. Excedente $7.700 (FX a favor) → "Sacar excedente" a Para asignar. Si FX en contra → "Cubrir faltante" desde otro sobre o Para asignar. **El usuario decide de dónde sale el golpe** — FX manual.

Orden 3↔4 flexible: pago parcial con firme existente no rompe nada; los slices esperan su conversión.

Caso Uruguay (flujo 1): US$100 con Visa USD contra Compras ARS con US$30 reservados → consume US$30 del slice (1:1) + $91.000 firmes a cotización del usuario (70×1.300). "Pago Visa USD" recibe US$30 firme (su moneda) + slice ARS $91.000 (a convertir ARS→USD antes de pagar, mismo mecanismo espejado).

Caso split (flujo del súper compartido): $100.000 con tarjeta, mi parte $60.000 → deuda $100.000, reserva +$100.000, sobre −$60.000; los $40.000 salen de Para asignar y vuelven cuando la pareja transfiere (income normal).

## 6. UX

- **/movimientos**: un solo flujo "Gasto" (cuenta tarjeta ⇒ `credit_expense` por atrás — muere la distinción artificial). Campos: total, "Mi parte" (default total), sobre, cotización solo si cruza moneda (pre-cargada con referencia). "Transferencia" acepta monedas distintas pidiendo cotización.
- **/buckets**: chip "Dólar ref: $X ✏️" editable; estimados en vivo.
- **/buckets/[id] de pago**: slices pendientes ("US$153,85 sin convertir"), Convertir, Sacar excedente (si firme > deuda), Cubrir faltante (si firme < deuda).
- Gating mono-moneda: usuario con una sola moneda no ve slices, ni cotizaciones, ni chip de referencia.

## 7. Impacto en lo existente y migración

- **Reducers (`balances.ts`)**: `bucketBalance` → efectos por slice; `bucketAvailableFromPeriods` → valuación con cotización de referencia; `toAssignByCurrency` agrupa efectos por moneda de la MARCA (reserva → `reserveCurrency`, firme → moneda del sobre). `accountBalance` sin cambios.
- **`movements.ts`**: caen las validaciones "misma moneda" de expense/credit_expense; entra el algoritmo de consumo por slices (lee slices actuales del sobre para decidir el split reserva/firme y escribe las marcas).
- **`assertNotPaymentBucket`**: dos excepciones sancionadas (cubrir faltante, sacar excedente), el resto sigue blindado.
- **Migración**: solo columnas nuevas nullable. Sin backfill. Movimientos viejos = sin marca = comportamiento actual.
- **`movement.delete`**: sigue gratis (todo derivado). Borrar un movimiento marcado restaura slices automáticamente.

## 8. Alcance / fuera de alcance

Fuera: registro de deudores ("quién me debe cuánto" — issue propio, dogfoodear si Para asignar alcanza), revaluación/fetch automático de FX, más monedas que ARS/USD (la referencia se promociona a tabla cuando lleguen), recordatorios (Hito 2), label "estimado" cosmético (follow-up Fase 1).

## 9. Testing

TDD estricto (vitest + E2E Playwright ya montados):

- **Unit reducers**: flujo 1 (consume 1:1 + resto con cotización), flujo 2 (slice viaja, Para asignar inmóvil en AMBAS monedas), flujo 3, split 60/40, mixto split+cross, backward compat (movimientos sin marca), delete restaura, mono-moneda idéntico a hoy.
- **Unit servicios**: algoritmo de consumo, topes (pagar > firme, sacar > excedente, cubrir > deuda), gating de excepciones al blindaje del bucket de pago.
- **E2E ciclo completo**: fondear ARS con USD → gastar Visa ARS → slice visible en Pago Visa → convertir a cotización distinta → pagar → sacar excedente; y el espejo con faltante.
