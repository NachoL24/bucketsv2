# Corrección auditada de medio de pago por MCP

El MCP delega en el mismo servicio que la aplicación web/móvil. No borra ni
recrea el gasto y no introduce un endpoint privilegiado o permisos nuevos.

1. `get_payment_correction_options({ movementId })` lista las tarjetas propias
   activas de la moneda del gasto. Esto no garantiza elegibilidad; la vista previa
   hace las validaciones completas.
2. `preview_payment_correction({ movementId, cardId })` devuelve el `snapshot`,
   saldos bancarios, deuda y cobertura antes/después, parte propia y cobros
   conservados. No escribe registros financieros.
3. Después de revisar los efectos, `correct_payment_method({ movementId, cardId,
   snapshot, reason, clientMutationId })` aplica la corrección transaccionalmente
   y devuelve `{ id, movementId }`: referencia de auditoría e ID original.

Opciones y vista previa requieren el scope existente `buckets:read`; aplicar
requiere `buckets:write`. No se amplían grants ni se cambian credenciales. Los
clientes OAuth sin escritura reciben el rechazo existente por permiso
insuficiente. API keys y stdio conservan su frontera de autenticación habitual.
El usuario siempre proviene del contexto autenticado, nunca de los argumentos.

La corrección conserva fecha, categoría, parte propia, recuperos e historial
inmutable de contactos. Ajusta las piernas de cuenta y la reserva verificable,
con auditoría; no realiza una transferencia bancaria ni dispone de deshacer
automático. No sustituirla por borrar/recrear o reconciliar saldos.

Generar un UUID de `clientMutationId` por corrección. Ante una respuesta incierta,
reintentar con los mismos argumentos y UUID: el servicio devuelve el resultado
ya registrado, sin duplicar auditoría o reserva. Una vista previa desactualizada
se rechaza sin cambios; revisar una nueva vista previa y usar una nueva clave.
Una clave reutilizada con argumentos diferentes produce conflicto.

La publicación requiere desplegar el commit en staging y refrescar el catálogo
de herramientas del cliente MCP. Que el servidor anuncie las herramientas no
demuestra que el cliente haya actualizado su catálogo. La comprobación de
disponibilidad debe usar `tools/list`, sin aplicar una corrección real.

Las pruebas en `src/server/mcp/payment-correction.test.ts` usan exclusivamente
la base local de integración: límites de usuario, contratos MCP/JSON-RPC,
recuperos pendientes/parciales/liquidados, reintentos concurrentes, snapshots
desactualizados y rollback ante fallo de reserva. Las pruebas de scopes comprueban
el rechazo de aplicar con sólo lectura antes de acceder a la base.
