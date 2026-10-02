# Buckets — Sobres multi-moneda con conversión diferida — Design

> Estado: **diseño aprobado por el CEO (modelo + UX + alcance)** — pendiente plan de implementación.
> Fecha: 2026-06-15
> Autor: CTO (sesión de brainstorming con Nacho)
> Origen: issue de dogfooding **"Sobres multi-moneda con conversión diferida"** (Buckets · Alta · bloquea uso diario). Notion: https://app.notion.com/p/380704bfa10b817d9945eed755ab6645

---

## 1. Problema

El usuario cobra en USD pero gasta en ARS (súper/comida con tarjeta, casa por transferencia), y maneja **ambas monedas en serio** (inversiones y gastos en las dos). Quiere **organizarse desde el día 1**: repartir cuántos dólares destina a cada sobre, aunque el gasto sea en pesos y la conversión sea posterior.

Hoy "Para asignar" es **por moneda**, con pozos ARS y USD que no se hablan: para presupuestar gastos en pesos hace falta tener pesos asignables, pero el ingreso entra en dólares y la conversión es posterior (a veces el mes siguiente). Resultado: no se puede organizar el día 1 sin convertir, y la app muestra un **"Para asignar ARS" negativo en rojo-alarma** aunque haya USD de sobra para cubrirlo. La **tarjeta de crédito** es el caso más complejo: el gasto es en pesos durante el mes, pero la plata está en dólares y la conversión se hace recién al cierre, el mes siguiente.

## 2. Decisiones tomadas (forks cerrados con el CEO)

1. **Cada sobre conserva UNA moneda de gasto** (Comida = ARS, Brasil = USD). La complejidad cross-moneda vive en el **fondeo**, no en el sobre. (Se descartó el sobre "dual" que tiene dos monedas adentro.)
2. **Se puede fondear un sobre desde el pozo de la otra moneda** ("reservar US$415 para Comida"). Esa reserva **descuenta de "Para asignar" de la moneda de origen (USD)**, no de la del sobre (ARS). Esto elimina el rojo fantasma.
3. **El monto se carga en cualquiera de las dos monedas** (en dólares o en pesos), según el sobre/usuario. No se impone una.
4. **Anclaje "lo que cargaste manda; el resto es estimado vivo"** (opción b): si reservás en dólares, el ancla es "US$415" y los pesos son un estimado a la cotización del momento; si cargás en pesos, al revés. **Nada se clava** hasta convertir de verdad.
5. **La conversión es un evento explícito** que hace el usuario cuando toca (al pagar, o antes por liquidez): un **cambio real** (`exchange`) que mueve plata y fija la cotización del día, más el paso de la reserva de "estimado en dólares" a "firme en pesos".
6. **La diferencia de FX se maneja MANUALMENTE**, no con revaluación automática. Si el dólar rinde distinto, el sobrante/faltante aparece en "Para asignar" de la moneda del sobre y el usuario lo reacomoda reasignando entre sobres. La app **no predice ni auto-ajusta** la cotización.
7. **El usuario mono-moneda no ve nada nuevo.** La opción "¿de qué pozo?" al fondear solo aparece con tenencias/sobres en más de una moneda. Solo-ARS o solo-USD ven la app **igual que hoy**.
8. **Cotización a mano en la v1**; sugerencia automática MEP/cripto por API (dolarapi/criptoya) como **fast-follow** (no se ata este cambio a una integración externa).

## 3. Modelo

### Concepto central
El fondeo de un sobre puede ser:
- **Firme**: en la moneda de gasto del sobre (comportamiento actual).
- **Reservado**: desde el pozo de **otra** moneda (estimado, sin convertir todavía).

Un fondeo, por lo tanto, recuerda **de qué moneda salió** (`monedaOrigen` + monto). Para el usuario mono-moneda, `monedaOrigen` == moneda del sobre **siempre** → el modelo colapsa al actual.

### Cantidades derivadas
- **Para asignar(moneda)** = `Σ plata real en cuentas de esa moneda` − `Σ fondeo que SALIÓ de esa moneda` (sin importar la moneda del sobre destino).
- **Disponible de un sobre** (en su moneda de gasto) = `fondeo firme (su moneda)` + `(reservas desde otra moneda × cotización estimada actual)` − `gastado`. Solo la parte reservada **flota** con la cotización; lo firme y lo gastado son fijos.

### La conversión (realizar una reserva)
Convertir = **un `exchange` real** (sale plata de la cuenta USD, entra a la cuenta ARS, a la cotización real del día) **+ re-apuntar** la parte convertida del fondeo: deja de ser "reservada desde USD" y pasa a ser "firme en ARS".
- Podés convertir **todo o parte** de la reserva. El usuario carga cuánto convierte (en cualquier moneda) y la cotización real.
- El sobrante/faltante respecto del plan aparece en **"Para asignar" de la moneda del sobre** y se reacomoda a mano.

## 4. Flujo de la plata e invariantes (ejemplos)

Invariante por moneda: **`Σ plata real(moneda) = Σ fondeo-salido-de(moneda) + "Para asignar"(moneda)`**. La novedad es que un fondeo puede salir de una moneda y apuntar a un sobre de otra.

**Reservar US$415 para Comida (sobre ARS). USD real = 2000, ARS real = 0:**

| | USD real | ARS real | Para asignar USD | Para asignar ARS | Comida |
|---|---|---|---|---|---|
| Inicial | 2000 | 0 | 2000 | 0 | — |
| Reservás US$415 | 2000 | 0 | **1585** | **0** | ≈$500k *(estimado)* |

→ Baja el pozo USD, el ARS no se toca. **No hay rojo fantasma.** (Ojo: si tenés pesos **reales** sin asignar, "Para asignar ARS" sí da **positivo** y la app te pide asignarlos — eso es correcto y deseado; lo que se elimina es solo el negativo **falso**.)

**Conversión "justa" (el dólar subió a 1250; convertís solo US$400 para los $500k que querés):**

| | USD real | ARS real | Para asignar USD | Para asignar ARS | Comida |
|---|---|---|---|---|---|
| Antes | 2000 | 0 | 1585 | 0 | ≈$500k *(est, US$415 reserv.)* |
| Convertís US$400 → $500k | **1600** | **500k** | 1585 | 0 | **$500k firmes + US$15 reserv.** |

→ Te "sobraron" US$15 (planeabas 415, usaste 400). Por defecto **quedan reservados en Comida** (= más disponible para gastar en ese sobre; siguen contando contra el pozo USD → Para asignar USD = 1600 − 15 = **1585**). Si los querés libres, los **sacás del sobre** con la acción de reasignar y vuelven a "Para asignar USD" (→ 1600). Ver §6.

**Variación de cotización (mismos US$415 convertidos enteros):**
- a 1300 → entran $539k, sobran **+$39k** en "Para asignar ARS" → reasignás a otro sobre.
- a 1100 → entran $456k, faltan **−$44k** → sacás de otro sobre.

## 5. La tarjeta de crédito (conversión diferida)

**Durante el mes (gastás, NO convertís):**
- Las categorías (Comida, etc.) están fondeadas con **dólares reservados**.
- Un `credit_expense` en pesos: baja el sobre categoría (estimado), sube la **deuda** de la tarjeta y sube el **sobre de pago** de la tarjeta — todo **sin convertir**. La plata sigue en USD.
- **Invariante clave:** lo comprometido para la tarjeta sigue contando contra el **pozo USD** (de donde salió la reserva), así que **"Para asignar ARS" se queda en 0** durante todo el mes. Nunca aparece el rojo de alarma.

**Al cierre (una conversión y pago):**
- La app informa "tenés que pagar $X".
- **Una** conversión: ~$X de dólares → pesos (transferencia real Walbit→Galicia, cotización del día).
- **`credit_payment`** con esos pesos. La diferencia de FX (sobró/faltó) se reacomoda a mano.
- El bucket reserve de la tarjeta mantiene su invariante `reserve ≈ deuda` en ARS durante todo el ciclo.

> **Punto interno más delicado (a detallar en el plan):** la "moneda de origen" del fondeo debe **seguir al valor** cuando se mueve entre sobres (categoría → sobre de pago vía `credit_expense`), para que lo comprometido-pero-no-convertido siga descontando del pozo USD y "Para asignar ARS" no se vaya a negativo. Es el principal desafío de implementación; el comportamiento requerido está fijado acá (ARS Para asignar = 0 hasta convertir), la representación exacta en el ledger se diseña en el plan.

## 6. UX

- **Fondear** (en la pestaña Buckets) gana un selector **"¿con qué moneda fondeás?"** — visible **solo si hay tenencias/sobres en más de una moneda**. Por defecto, la moneda del sobre. El monto se ingresa en la moneda elegida; la app muestra el equivalente estimado en la otra.
- **El sobre** muestra su disponible distinguiendo **firme** vs **estimado** (la parte reservada en otra moneda, marcada como estimado a cotización actual).
- **Nueva acción "Convertir"** sobre el sobre/reserva: elegís cuánto convertís (en cualquier moneda) + la cotización real → genera el `exchange` y pasa esa parte a firme. Si convertís **de menos** (el dólar te favoreció), el **vuelto queda reservado en el sobre** (más disponible para gastar ahí) y lo podés **sacar a "Para asignar"** con reasignar. Si convertís de más / el dólar bajó, el faltante sale del pozo correspondiente o lo cubrís reasignando desde otro sobre.
- **"Para asignar"** por moneda como hoy, pero ahora refleja las reservas cruzadas (el pozo de origen baja, el del sobre no).
- **Tarjeta**: al cierre, flujo "convertir y pagar" (una conversión del tamaño del resumen + `credit_payment`).
- **Reasignar** entre sobres se generaliza para mover también reservas (el mecanismo de manejo manual de la diferencia de FX).

## 7. Impacto en lo existente y migración

- **Modelo de datos**: el fondeo por período (`bucket_periods.allocated`) pasa a registrar **moneda de origen** (o un mecanismo equivalente que distinga firme vs reservado-desde-otra-moneda). Migración de datos: los `allocated` actuales son todos firmes en la moneda del sobre → `monedaOrigen = moneda del sobre`. Nacho es el único usuario y staging se resetea fácil → riesgo bajo.
- **Cálculos**: generalizar `toAssign` (descontar por moneda de origen) y el disponible del sobre (firme + reservado×cotización − gastado). El `exchange` ya existe y se reusa para la conversión.
- **Tarjeta**: el flujo `credit_expense`/`credit_payment` no cambia su mecánica ARS; lo nuevo es que la moneda de origen siga al valor (§5).
- **Cotización**: campo de tipo de cambio en reservar (estimado) y convertir (real), ingresado a mano. API MEP/cripto = fast-follow.
- **Tests**: Strict TDD. Foco en los cálculos puros (Para asignar por pozo con reservas cruzadas, disponible firme+estimado, conversión total/parcial con sobrante/faltante) como funciones testeables sin DB, + integración de reservar/convertir/tarjeta, + E2E del flujo reservar→gastar→convertir.

## 8. Alcance / fuera de alcance

**En alcance**: reservar fondeo desde el otro pozo, "Para asignar" por moneda consciente de reservas cruzadas, sobre con disponible firme+estimado, conversión explícita (total/parcial) con manejo manual del FX, integración con la tarjeta (conversión diferida al cierre), degradación a mono-moneda.

**Fuera de alcance (otros issues / fast-follows)**:
- **Sugerencia automática de cotización** (MEP/cripto por API) — fast-follow.
- **Revaluación automática de FX** — por diseño es manual (§2.6).
- Cuentas/sobres de inversión con valuación — change aparte.
- Limpieza del tipo `bucket_transfer` muerto (no relacionado).

## 9. Secuencia

Cambio de fondo (toca fondeo, sobres, `exchange` y tarjeta). Se escribe como un solo spec, pero la implementación se **corta en fases** (lo resuelve el plan):
- **Fase 1 — Núcleo**: reservar desde el otro pozo, "Para asignar" por moneda con reservas cruzadas, disponible firme+estimado, conversión total/parcial. Resuelve el grueso del dolor del día 1.
- **Fase 2 — Tarjeta**: conversión diferida al cierre (la "moneda de origen sigue al valor" a través de `credit_expense`/`credit_payment`).

Se apoya en el modelo de sobres y el de fondeo de cuentas (adjustment) ya live en staging.
