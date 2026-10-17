# Buckets — Product Brief V1 (histórico)

> Documento de discovery de mayo de 2026, conservado como referencia histórica.
> Para el producto actual, estado de implementación y prioridades, consultar
> [Estado actual de Buckets](02-current-product-status.md) y el [README](../../README.md).
> Las fases futuras y el loop Telegram descritos aquí no son una lista de capacidades entregadas.

> Estado: **borrador para revisión del CEO**
> Versión: 0.1
> Fecha: 2026-05-16
> Autor: CPO (sesión de discovery)

---

## 1. Visión

Buckets es la primera app de finanzas personales **diseñada alrededor de la fricción de input**, no alrededor de los reportes.
Combina **presupuesto base cero** (en la línea de YNAB) con **finanzas sociales** (en la línea de Splitwise), pero su tesis central no es ninguna de esas dos cosas — es que **el 90% de los gastos personales son predecibles o detectables**, y por lo tanto no deberías estar cargándolos a mano.

En V1, Buckets le pregunta al usuario por sus gastos en lugar de esperar que él se acuerde. El usuario configura el presupuesto en una web; el día a día vive en un bot de Telegram.

---

## 2. Persona Primaria

**Nombre interno**: Nacho-tipo
**Edad**: 20–25
**Contexto laboral**: Recién entró al mercado o trabaja hace poco. Una fracción significativa cobra en USD (trabajo para el exterior).
**Contexto de vida**: Recién independizada. Vive sola o en pareja. Sin hijos.
**Geografía**: Argentina.

### Jobs-To-Be-Done
1. **Saber, en cualquier momento, cuánto tengo y dónde.** Hoy no lo sé. Tengo plata distribuida en banco, MP, MODO, efectivo, USD.
2. **Saber en qué se me va la plata.** Sospecho que se me escurre y no entiendo cómo.
3. **Separar la plata por destino antes de gastarla.** "Esto es para alquiler, esto para ahorro USD, esto para viaje, esto puedo gastar libre."
4. **No odiar cargar gastos.** Probé apps. Las abandoné porque cargar gastos lleva demasiado tiempo. **Este es el deal-breaker.**
5. **Manejar pesos y dólares sin volverme loco.** Cobro en USD, gasto en ARS, ahorro en USD. La conversión varía día a día y según plataforma.

### Dolor verbalizado por la persona
> *"Probé cientos de apps y todas las abandoné por el tiempo que lleva anotar los gastos."*

Esto **no** es un detalle. Esto **es** el producto.

---

## 3. Wedge — Por qué Buckets puede ganar

El mercado tiene tres tipos de apps:
- **Apps de tracking puro** (Fintonic, Wallet, Money Manager) — manuales, exigen disciplina sobrehumana, churnean rápido.
- **YNAB / similares** — modelo conceptual potente (base cero) pero la carga sigue siendo manual y dolorosa, y multi-currency es pésimo.
- **Splitwise** — resuelve un problema (split de gastos) pero no es presupuesto.

**Buckets gana en la intersección de tres movimientos que ninguna app de las anteriores hace bien**:

1. **Input invertido** — la app inicia la conversación con el usuario, no al revés. Tres modos de input (Predictivo, Reactivo, Social) en lugar de "abrí la app y escribí". En V1 entregamos sólo el Modo Predictivo, pero ya el solo hecho de que la app te recuerde por Telegram *"¿pagaste la psicóloga?"* y vos confirmes con un emoji es una experiencia radicalmente distinta.
2. **Multi-moneda nativo argentino** — manejo de ARS y USD con cotizaciones explícitas por movimiento de conversión, sin pretender que existe una sola "tasa oficial".
3. **Base cero + social en el mismo modelo** — el usuario no tiene que decidir entre tener un budget o dividir gastos con su pareja. V1 entrega base cero sólido; V2 le suma split sin romper el modelo.

---

## 4. Roadmap V1 → V3

| Versión | Modo de input | Capa diaria | Capa configuración | Compartir con otros |
|---|---|---|---|---|
| **V1** | Predictivo + manual fallback | **Telegram bot** | Web | No (single user) |
| **V1.1** | Igual a V1 | **+ WhatsApp** | Web | No |
| **V2** | + Social (splits, deudas, ledger) | Telegram + WhatsApp | Web | Sí |
| **V3** | + Reactivo (lectura de notificaciones bancarias) | + push mobile | Web + mobile nativa | Sí |

**Justificación de orden**:
- Predictivo primero porque ataca el backbone (recurrentes), no depende de permisos de OS, y funciona idéntico en web/iOS/Android/bot.
- Social segundo porque consolida dos apps (Buckets + Splitwise) en una y aprovecha la base de usuarios de V1.
- Reactivo tercero porque iOS prohíbe a apps de terceros leer notificaciones ajenas, y queremos paridad multi-plataforma.

---

## 5. Scope V1 — Qué entra y qué NO

### ✅ Entra en V1

**Capa 1 — Web (configuración + reportes)**
- Auth básico (email + password). Sin OAuth en V1.
- Gestión de cuentas (bank, wallet, cash, tarjeta de crédito) con moneda nativa.
- Gestión de buckets (ver sección 6).
- Carga manual de movimientos (ingreso, gasto, transferencia, conversión de moneda).
- Definición de reglas recurrentes (la fuente del Modo Predictivo).
- Overview básico: balance total, balance por cuenta, balance por bucket, gastado este mes vs presupuestado.
- Historial de movimientos filtrable por fecha, cuenta, bucket.
- Vinculación con Telegram bot vía token de un solo uso.

**Capa 2 — Telegram Bot (loop diario)**
- `/start <token>` para vincular cuenta.
- Mensajes proactivos disparados por reglas recurrentes: *"¿Pagaste la academia de básquet ($25.000)? ✅ Sí / ⏰ Mañana / ❌ No este mes"*.
- Carga rápida de gasto manual: `/gasto 3500 cafetería` → bot sugiere bucket basado en historial → usuario confirma con un tap.
- Consulta rápida: `/saldo` → devuelve balance total y por bucket principal.
- Confirmación de movimientos creados en web (opcional, configurable).

### ❌ NO entra en V1 (explícito)

- Split de gastos / cualquier funcionalidad social → V2.
- Lectura de notificaciones de banco → V3.
- App móvil nativa → V3 (V1/V1.1 usan web responsive + Telegram).
- WhatsApp → V1.1.
- Conexión con bancos vía API (Plaid-style) → no está en el roadmap actual.
- Importación de extractos bancarios / CSV → fuera de V1, probablemente V1.2.
- OAuth social → V2 o cuando justifique el esfuerzo.
- Reportes avanzados, proyecciones, sugerencias de presupuesto → V2+.
- Internacionalización (multi-language) → fuera de V1. Solo español rioplatense.
- Soporte de monedas más allá de ARS y USD → V2+.

---

## 6. Modelo de Dominio Propuesto

Propongo estas entidades y semántica. **Reaccionar y rebatir donde corresponda.**

### 6.1 `Account` (Cuenta)
Una cuenta es **un lugar donde vive plata** en el mundo real.
- Tipos: `bank`, `wallet` (MP, MODO), `cash`, `credit_card`.
- **Tiene una moneda nativa (ARS o USD)**. Esto no se cambia después de crearla.
- Balance = suma de movimientos. Para `credit_card`, el balance representa **deuda** (cuánto debe el usuario al banco).
- Una persona puede tener N cuentas, mezclando monedas.

#### Caso especial: tarjeta de crédito multi-moneda
Una tarjeta física en Argentina puede tener **consumos en ARS y consumos en USD** que se pagan por separado. **Las modelamos como dos `Account` distintos del tipo `credit_card`**, uno por moneda (ej: `Galicia Visa ARS` y `Galicia Visa USD`). Pertenecen a la misma tarjeta física pero son cuentas independientes en el modelo. Esto mantiene la invariante "una cuenta = una moneda" y refleja la realidad operativa: el resumen ya las muestra separadas y se pagan por separado.

Agrupación visual en la UI: por convención de nombres en V1, sin entidad formal "card group". Si más adelante hace falta, se agrega un campo `group` o `physical_account_id` sin romper compatibilidad.

Caso borde: pagar el resumen USD usando pesos (porque el usuario no tiene USD físicos) se modela como un `exchange` seguido de un `transfer`. Es una secuencia de dos movimientos, fea de UX pero limpia de modelo. Pendiente para CTO: ¿lo encapsulamos en un único action de UI "pago resumen en otra moneda"?

### 6.2 `Bucket` (Alcancía / Categoría)
Un bucket es **una asignación de propósito** sobre la plata del usuario. Es plata reservada virtualmente para algo.
**Propongo tres tipos** (esto es donde más quiero feedback):

| Tipo | Comportamiento | Ejemplo |
|---|---|---|
| `monthly` | Se rellena cada mes con un monto presupuestado. Lo gastado se descuenta. **Default: el remanente al fin de mes rolea al mes siguiente (estilo YNAB).** Configurable por bucket: el usuario puede forzar `reset` en categorías donde el rollover no tenga sentido (ej: `Salidas`). | Supermercado, salidas, café |
| `goal` | Suma aportes a lo largo del tiempo. **Target (monto objetivo) y deadline son OPCIONALES.** Con target → muestra barra de progreso. Sin target → fondo abierto que solo acumula (ej: fondo de emergencia, ahorro personal sin techo). No "se gasta" mes a mes. | Con target: vacaciones, fondo USD para mudanza. Sin target: fondo de emergencia, ahorro personal |
| `reserve` | Plata apartada esperando un pago puntual. Sin reinicio mensual. **También es el tipo que respalda el pago de tarjeta de crédito** (ver Sección 6.6). | Alquiler del mes, ABL, expensas, "Pago Visa" |

**Cada bucket tiene una moneda** (ARS o USD). No hay buckets multi-moneda. Un bucket "Ahorro USD" es distinto de un bucket "Ahorro ARS".

### 6.3 `Movement` (Movimiento)
Un movimiento es **un evento real** que cambia balances.
- Tipos:
  - `income` (ingreso): sale de "afuera", entra a una cuenta, se asigna a un bucket o queda sin asignar.
  - `expense` (gasto): sale de una cuenta, descuenta de un bucket.
  - `transfer` (transferencia entre cuentas propias misma moneda): no toca buckets, solo mueve plata.
  - `exchange` (conversión de moneda entre cuentas propias de distinta moneda): el usuario ingresa monto origen, monto destino y cotización efectiva. **No usamos cotización automática.** En la UI se proponen además conversiones de asignaciones entre buckets de igual nombre y monedas origen/destino; el usuario puede revisarlas o desactivarlas antes de guardar.
  - `bucket_exchange` (conversión auditable de asignación entre dos buckets de monedas distintas): registra el monto que sale del sobre origen y entra al sobre destino usando la cotización del exchange asociado.
  - `bucket_transfer` (mover plata entre buckets sin tocar cuentas): para reasignar presupuesto.
  - `credit_expense` (gasto pagado con tarjeta de crédito): caso compuesto. Descuenta del bucket de la categoría, **incrementa la deuda del `Account credit_card`**, y **mueve la plata al bucket `reserve` de pago de esa tarjeta**. Ver Sección 6.6.
  - `credit_payment` (pago del resumen de la tarjeta): sale plata de una cuenta real (caja/banco), baja la deuda del `Account credit_card`, y vacía (total o parcialmente) el bucket `reserve` de pago. Ver Sección 6.6.

### 6.4 `RecurrentRule` (Regla Recurrente)
La fuente del Modo Predictivo.
- Frecuencia: `monthly`, `weekly`, `custom` (cada N días).
- Día del mes / día de la semana.
- Monto esperado: puede ser fijo (alquiler) o rango (psicóloga, varía por sesión).
- Cuenta sugerida.
- Bucket sugerido.
- Destinatario (texto libre o contacto en V2+).
- Anticipación del recordatorio (ej: avisar 2 días antes del día esperado).

### 6.5 `TelegramLink`
- Asocia un `User` con un `chat_id` de Telegram.
- Vínculo creado vía token de un solo uso generado en la web.

### 6.6 Tarjeta de crédito en base cero (modelo completo — V1)

**Problema**: cuando gastás con crédito, el gasto ocurre HOY pero la plata sale de tu cuenta recién al cierre. Si la app solo descuenta del bucket de categoría, te miente: muestra plata que ya está comprometida, y al cierre no tenés con qué pagar. Esto rompe el JTBD #1 ("saber cuánto tengo de verdad").

**Solución (estilo YNAB, usando piezas que ya tenemos)**:

Cada `Account credit_card` tiene un **bucket `reserve` de pago asociado** (ej: "Pago Galicia Visa ARS"). El modelo lo crea/vincula automáticamente al crear la tarjeta.

1. **Gasto con crédito** (`credit_expense`): comprás $5.000 en Salidas con la Visa.
   - Bucket "Salidas" baja $5.000 (el gasto ocurrió).
   - Deuda del `Account` Visa sube $5.000.
   - Bucket `reserve` "Pago Visa" sube $5.000 (la plata queda apartada esperando el cierre).
   - **Invariante**: en todo momento, el bucket de pago ≈ la deuda de la tarjeta. Siempre tenés reservado lo que debés.

2. **Pago del resumen** (`credit_payment`): al cierre pagás la Visa desde tu caja de ahorro.
   - Sale plata de la caja de ahorro.
   - Deuda del `Account` Visa baja.
   - Bucket `reserve` "Pago Visa" se vacía (total o parcialmente, según cuánto pagues).

Esto responde las dos necesidades del CEO de una sola vez: el gasto **impacta el bucket del mes actual** (paso 1, descuento de "Salidas") **y** queda **reservado para cuando cierre la tarjeta** (paso 1, incremento del reserve). Sin contradicción.

**Recordatorio de cierre**: el cierre/vencimiento de cada tarjeta se modela como una `RecurrentRule` que dispara el recordatorio de `credit_payment` por Telegram.

**Decisión CEO 2026-06-07**: modelo completo desde V1 (no versión simplificada). Justificación: la persona usa crédito activamente; una app que miente sobre el saldo disponible falla en su promesa central.

**Visibilidad del bucket de pago (decisión CEO 2026-06-07)**: el bucket `reserve` de pago de tarjeta **es VISIBLE** en el listado de buckets, agrupado visualmente bajo su tarjeta (no suelto entre categorías). Razón: en finanzas, esconder plata traiciona la promesa "sabé cuánto tenés y dónde". Transparencia sin desorden.

### Lo que NO está en el modelo de V1
- `Contact` (otro usuario o no-usuario con el que compartís gastos) → V2.
- `SplitRule`, `Debt`, `Settlement` → V2.
- `NotificationCapture` → V3.

---

## 7. Métricas de Éxito de V1

V1 es un **éxito** si, tres meses después del lanzamiento beta con 20-50 usuarios reales del perfil persona:

1. **D30 retention ≥ 40%** — al menos 4 de cada 10 usuarios siguen activos al mes.
2. **≥ 70% de gastos recurrentes confirmados vía Telegram** — versus carga manual desde web. Si la gente sigue cargando manual, perdimos.
3. **Tiempo mediano de confirmación de un recordatorio Telegram < 10 segundos** desde que llega el mensaje hasta que el usuario responde.
4. **NPS ≥ 30** entre usuarios que la usaron ≥ 30 días.
5. **Al menos 5 usuarios** que dicen explícitamente *"abandoné [YNAB / Splitwise / Wallet / Excel] por Buckets"*.

Si fallamos en 2, V1 no logró su objetivo central (input frictionless). Hay que iterar antes de avanzar a V2.

---

## 8. Preguntas Abiertas (para resolver antes / con el CTO)

1. **Hosting de Telegram bot**: ¿webhook propio o long-polling? Decide complejidad de despliegue.
2. **Cotización USD/ARS**: V1 es manual. ¿En algún momento ofrecemos cotización sugerida (oficial, blue, MEP) como conveniencia, sin forzarla?
3. ~~**Tarjeta de crédito**: ¿la modelamos como cuenta con balance negativo, o como entidad aparte con ciclo de cierre?~~ **RESUELTO 2026-05-18**: cuenta tipo `credit_card` cuyo balance representa deuda; si la tarjeta física tiene consumos en ARS y USD, se desdobla en dos `Account` independientes (ver Sección 6.1).
4. ~~**Rolling de remanente de buckets `monthly`**: ¿default es rolar o reiniciar?~~ **RESUELTO 2026-05-23**: rollover por default, configurable por bucket (override a `reset`).
5. **Carga rápida desde Telegram que no matchea ninguna regla recurrente**: ¿cómo sugerimos bucket si no hay historial todavía? ¿Heurísticas por keywords?
6. **Privacidad de mensajes Telegram**: estamos mandando montos de gastos por un canal de terceros. ¿Disclosure explícito al usuario? ¿Cifrado de algún tipo?
7. ~~**Modelo de monetización**: out of scope de este brief, pero hay que pensarlo. ¿Free + premium? ¿Pago directo? ¿Cuánto puede esperar?~~ **RESUELTO 2026-05-23**: V1 gratis (validación de modelo, sin monetización planeada). Diseño preparado para freemium en V1.1/V2 — ver Sección 8.bis.

---

## 8.bis. Monetización (intención estratégica)

- **V1**: 100% gratis. Sin tier, sin paywall. Objetivo único = validar el Modo Predictivo y retención.
- **V1.1 / V2**: introducción de **freemium**. Tier gratis con límites de capacidad (X buckets, X reglas recurrentes, X cuentas — números a definir con datos reales de V1). Tier paid destraba capacidad + features sociales avanzados + exports + reportes avanzados.
- **Implicancias para el modelo desde V1**:
  - `User` debe tener `subscription_tier` desde el primer schema (aunque solo exista el valor `free`).
  - Toda creación de entidades sujeta a límite por tier debe pasar por una función central `enforce_quota(user, entity_type)` aunque en V1 esa función simplemente retorne `ok`.
  - Esto evita refactor traumático cuando entre el paywall.
- **Camino Premium-only (tipo YNAB) descartado para V1**: barrera de adopción muy alta para la persona target en Argentina.

---

## 9. Próximos pasos

1. **CEO revisa y rebate este brief** (especialmente sección 6 y preguntas abiertas).
2. Ajustamos lo que haga falta.
3. Convocamos al **CTO subagent** con este brief como input para que diseñe la arquitectura técnica de V1.
4. Con arquitectura definida, armamos roadmap de implementación por sprints.

---
*Fin del Product Brief V1.*
