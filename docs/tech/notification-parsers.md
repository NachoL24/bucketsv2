# Captura normalizada por proveedor

El listener Android extrae texto y metadata de paquetes permitidos. La semántica
financiera se resuelve en un registro TypeScript de `NotificationParser`, compartido
por el runtime web y el shell local de Capacitor.

## Contrato

Cada adapter declara proveedor, fragmentos de package Android, términos de captura,
matching y parseo. El registro configura el filtro nativo mediante el plugin;
agregar un adapter no requiere editar el listener. Sólo se escuchan los paquetes
permitidos, nunca todas las notificaciones del teléfono.

El evento común conserva ID, proveedor/fuentes, timestamp, dirección propuesta
(`expense`, `income`, `transfer`, `unknown`), importe decimal en string, moneda
ARS/USD o `null`, comercio opcional, confianza y razones de revisión. Se calcula un
fingerprint SHA-256 de proveedor, timestamp y texto como metadata de diagnóstico;
no es una autorización ni una orden de crear un movimiento.

Galicia y Google Pay/Wallet tienen adapters iniciales y fixtures sintéticos por
proveedor. Los fixtures cubren separadores argentinos/estadounidenses, monedas
antes y después del importe, ingresos, transferencias, devoluciones, saldos, números
de tarjeta/fechas, marketing y rechazos. No contienen notificaciones personales.

## Fallos hacia revisión

- Sin importe monetario explícito, o con importes distintos/ambiguos: importe vacío.
- Sin moneda identificable o con ARS/USD mezclados: moneda `null`. Google Wallet
  también exige revisión para `$` sin calificador; sólo el adapter local de Galicia
  interpreta esa notación como ARS.
- Un separador aislado con tres dígitos decimales no se interpreta silenciosamente.
- Una devolución queda con dirección desconocida y revisión obligatoria.
- Rechazos y promociones reconocidos no generan candidatos de gasto.
- La mención de saldo/límite impide usar ese valor como importe de compra.
- Un fallo del parser de un proveedor reconocido conserva un candidato de baja
  confianza, sin inferir importe ni moneda.

Todos los candidatos requieren revisión humana; no existe auto-aplicación. La UI
permite completar/corregir importe y moneda y exige ambos antes de confirmar. Cambiar
moneda limpia las selecciones de cuenta y bucket. No se agrupan compras distintas
del mismo proveedor sólo por comercio/importe, ni ingresos con gastos coincidentes.

El texto original queda en el inbox local para esa revisión. No se incorpora al
payload de movimientos ni se envía automáticamente al backend. La retención/cifrado
sigue en #110, incluyendo el PR #155; esta entrega no afirma resolver esa política.

## Añadir un proveedor

1. Implementar `NotificationParser` y registrarlo en `notificationParsers`.
2. Declarar un matching de package acotado y términos de captura financieros.
3. Añadir fixtures anonimizados para formatos válidos, copy desconocido, monedas y
   falsos positivos. Mantener los casos dudosos en baja confianza.
4. Ejecutar `npx vitest run src/lib/offline/parsers`, tipos, lint y builds web/shell.
5. Verificar un APK en Android con permisos de notificaciones y copiar el resultado
   normalizado esperado a un fixture sin datos personales.

Los parsers iniciales no garantizan cobertura de todo el copy real de los bancos;
se amplían mediante fixtures, no reutilizando el primer número encontrado. El
workflow Android ahora compila APKs de debug también en PRs relevantes; no despliega
ni requiere firma de release. La ejecución local no verifica el dispositivo porque
no hay Android SDK/emulador disponible en esta máquina.
