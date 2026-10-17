# Buckets: producto y estado actual

Revisión del 16 de octubre de 2026, basada en `staging` hasta `a4f48a6`.
Este documento sustituye al brief original como descripción del estado actual;
el [brief V1](01-product-brief-v1.md) queda como contexto histórico de discovery.
Los PRs abiertos no se cuentan como entregas integradas.

## Tesis y experiencia

Reducir la fricción de mantener las finanzas actualizadas mediante captura y
confirmación, presupuesto base cero, multi-moneda y gastos compartidos. El flujo
manual debe seguir siendo claro: tipo → monto → cuenta → bucket, con decisiones
explícitas sobre moneda, parte propia y contraparte.

La respuesta de confianza combina dinero real, asignaciones, deuda, cobertura de
tarjeta y recuperos pendientes. Los importes ARS/USD no se suman nominalmente;
las conversiones mostradas usan la tasa elegida por el usuario. Ninguna pantalla
puede inferir el saldo bancario real sin una observación o extracto del usuario.

## Implementado en la web y dominio

| Capacidad | Alcance y límite |
| --- | --- |
| Cuentas y movimientos | Cuentas reales/tarjetas, ingresos, gastos, transferencias y cambios de moneda. Ledger canónico con montos Decimal. |
| Buckets | Fondeo, retiro, metas y reservas por moneda de origen; conversión diferida explícita. |
| Tarjetas | Deuda y bucket de pago separados; cobertura firme y extranjera. Los recuperos cobrados reservan hasta el faltante total. |
| Gastos compartidos | Total en la cuenta y parte propia en bucket; recuperos parciales auditables. Se protege el borrado de cobros vinculados. |
| Contactos | Identidad normalizada, saldos ARS/USD, timeline y gastos pagados por contactos. La evolución completa de liquidaciones e históricos sigue en #127. |
| Reconciliación | Diagnóstico interno y registros de observación externa; no se reemplazan balances silenciosamente. |
| Patrimonio | Cálculo de activos menos deuda, equivalencias explícitas y card en resumen. La presentación restante se sigue en #18. |
| Recurrentes | Reglas, materialización de recordatorios, confirmación con importe real y omisión. |
| Autenticación | Contraseña y vinculación de Google a cuentas existentes cuando está configurado. |
| MCP | Herramientas sobre servicios compartidos, API keys y OAuth con permisos explícitos; no equivale a acceso financiero irrestricto. |

Estas capacidades tienen pruebas, pero no se afirma que todo el producto esté
listo para una beta pública ni que todos los casos de uso se hayan verificado en
Android. Los reportes históricos, imports y cuotas estructuradas siguen pendientes.

## Beta y experimental

- **Capacitor** es el cliente Android activo. El shell local, sesión segura y
  lifecycle móvil existen; sus pantallas aún no tienen paridad completa con la web.
  [#102](https://github.com/NachoL24/bucketsv2/issues/102) sigue la sesión y lectura
  de caché durante uso offline.
- **Offline** usa snapshots aislados por usuario y una outbox con claves
  idempotentes. No es una segunda contabilidad; la sincronización depende del
  backend canónico. Se debe verificar cada recorrido en el dispositivo.
- **Captura de notificaciones** tiene listener/plugin Android, inbox y revisión
  humana; no se debe interpretar como soporte general de todos los bancos. La
  normalización por proveedor está en [#109](https://github.com/NachoL24/bucketsv2/issues/109).
- **Privacidad de captura** continúa en [#110](https://github.com/NachoL24/bucketsv2/issues/110).
  Hay trabajo abierto sobre retención, cifrado y logs. El PR #155 elimina texto de
  candidatos terminados, pero no completa toda esa política.
- **Telegram** conserva infraestructura inicial de webhook; no es el loop principal
  entregado. La presencia de variables o dependencias no prueba un bot completo.
- **Flutter (`mobile/`)** es referencia de una migración previa, no el cliente que
  se debe ampliar para Android.

## Planificado y prioridades

La fuente de prioridades es [#117: backlog de producto y técnica](https://github.com/NachoL24/bucketsv2/issues/117).

| Trabajo | Seguimiento |
| --- | --- |
| Reglas auditables por comercio y split sugerido | [#98](https://github.com/NachoL24/bucketsv2/issues/98) |
| Importación con preview y deduplicación | [#97](https://github.com/NachoL24/bucketsv2/issues/97) |
| Búsqueda, filtros y exportación del historial | [#100](https://github.com/NachoL24/bucketsv2/issues/100) |
| Reportes mínimos: ingresos/gastos y evolución patrimonial | [#111](https://github.com/NachoL24/bucketsv2/issues/111) |
| Límites de abuso compartidos y proxy confiable | [#112](https://github.com/NachoL24/bucketsv2/issues/112) |
| Summary backend y menos historial descargado en home | [#113](https://github.com/NachoL24/bucketsv2/issues/113) |
| Modularización frontend y dashboard configurable | [#114](https://github.com/NachoL24/bucketsv2/issues/114), [#116](https://github.com/NachoL24/bucketsv2/issues/116) |
| Cuotas estructuradas y proyección de tarjeta | [#99](https://github.com/NachoL24/bucketsv2/issues/99) |

No priorizar ahora inversiones/portfolio, sincronización bancaria externa,
chat financiero como interfaz principal, docenas de reportes o rehacer mobile
nativo desde cero. La automatización futura debe explicar sus propuestas y fallar
hacia revisión; no inventar ni duplicar movimientos.

## Criterio de entrega

Distinguir código implementado, pruebas ejecutadas, validación Android y despliegue.
Un PR abierto sigue pendiente de integración; cerrar un issue requiere revisar su
alcance completo. Integridad y privacidad tienen prioridad sobre sumar features.
