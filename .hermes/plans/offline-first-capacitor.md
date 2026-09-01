# Offline-first en Capacitor

## Objetivo
Permitir que la app Android registre movimientos sin internet, muestre el estado local conocido y sincronice automáticamente al recuperar conectividad, sin duplicar movimientos ni sobrescribir datos.

## Arquitectura objetivo

```text
Frontend local dentro del APK
        |
        +-- Read model local (SQLite)
        +-- Outbox de comandos pendientes
        +-- Sync idempotente con Buckets API/tRPC
        +-- Web remota para datos frescos cuando hay conexión
```

## Restricción actual
`capacitor.config.ts` usa `server.url` apuntando a staging. Sin internet el WebView no tiene frontend. Además las rutas Next del dashboard usan `auth()` y server rendering, por lo que no pueden copiarse directamente como un export estático sin una adaptación de autenticación y datos.

## Fases

### Fase 1 — contrato de sincronización e idempotencia
- Agregar `clientMutationId`/idempotency key al contrato de creación de movimientos.
- Persistirlo en el movimiento o en una tabla de comandos procesados, con unicidad por usuario.
- Repetir un comando después de timeout debe devolver el movimiento existente, nunca crear otro.
- Cubrir ingresos, gastos, transferencias, tarjetas y gastos compartidos.
- Mantener Decimal y las validaciones contables del servidor como autoridad final.

### Fase 2 — almacenamiento local y outbox
- Agregar SQLite para Android mediante Capacitor Community SQLite.
- Usar IndexedDB como fallback para navegador/desarrollo.
- Tablas locales: `accounts`, `buckets`, `movements`, `recoveries`, `outbox`, `sync_metadata`.
- Outbox con estados `pending`, `syncing`, `failed`, `synced`, intentos y último error.
- Encriptar el almacenamiento local o protegerlo con Keychain/Keystore; nunca guardar passwords.
- Cargar el último snapshot conocido al abrir la app sin red.

### Fase 3 — frontend local Capacitor
- Retirar la dependencia obligatoria de `server.url`.
- Empaquetar una app web local que mantenga los mismos tokens, componentes y navegación visual.
- Separar el guard de Next server (`auth()`) de la sesión mobile local.
- Usar el token mobile existente solo para sincronizar; la primera autenticación continúa requiriendo internet.
- Con sesión previamente validada, permitir abrir la app offline hasta que el token necesite renovación.

### Fase 4 — sincronización
- Detectar `online/offline` y ejecutar sync al iniciar, volver a foreground y recuperar red.
- Enviar la outbox FIFO, con backoff y límite de reintentos.
- Actualizar el read model local con la respuesta canónica del servidor.
- Marcar conflictos o errores de validación para resolución explícita; nunca descartar silenciosamente.
- Mostrar estado: `Sin conexión`, `X pendientes`, `Sincronizado`, `Revisar error`.

### Fase 5 — UX y validación
- Quick Add funciona offline y muestra `Guardado localmente`.
- El usuario puede revisar, editar o eliminar comandos pendientes antes de sincronizar.
- El dashboard muestra snapshot local con marca de fecha y estado de frescura.
- Probar modo avión, timeout a mitad de sync, doble toque, duplicados, token vencido, gastos compartidos y tarjetas.
- Verificar instalación Android y build release con firma persistente.

## Decisión recomendada
Empezar por Fase 1 + Fase 2 + un vertical slice de Quick Add offline. Después incorporar dashboard local. Esto entrega valor rápido y reduce el riesgo de intentar convertir todo Next.js a estático en un solo cambio.

## No hacer
- No insertar movimientos directamente en una base local sin idempotencia server-side.
- No confiar en el saldo local como verdad final después de sincronizar.
- No registrar automáticamente notificaciones sin confirmación.
- No guardar passwords ni tokens en texto plano.
- No mantener simultáneamente lógica contable distinta en Flutter y web.
