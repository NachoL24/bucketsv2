# OAuth para conectar el MCP de Buckets con ChatGPT

## Alcance y compatibilidad

Esta implementación agrega un cliente OAuth público preconfigurado, Authorization Code + PKCE S256, sin un proveedor de identidad externo adicional. El usuario entra con su cuenta de Buckets usando contraseña o Google previamente vinculado, revisa el permiso y acepta o cancela. Conserva el Google login y la vinculación segura existentes: el grant apunta al mismo `User.id` y datos existentes.

- ChatGPT: endpoint `https://<dominio>/api/mcp`, OAuth público sin client secret.
- Hermes: las API keys `bkt_live_`, stdio y el transporte legacy SSE siguen funcionando con sus permisos históricos. Las API keys no pasan a ser read-only.
- OAuth se acepta sólo en `/api/mcp`; no se habilitan sesiones legacy SSE para tokens OAuth.
- El endpoint directo negocia versiones MCP 2024-11-05, 2025-03-26 y 2025-06-18 para OAuth. No se anuncia cumplimiento del protocolo 2026. Usa respuestas JSON y notificaciones con 202; no abre un stream GET ni conserva una sesión HTTP.
- No se implementan registro dinámico (DCR), CIMD, clientes confidenciales ni JWT. Es deliberadamente un cliente estático de superficie pequeña.

## Configuración (sólo después de revisar y desplegar)

1. Aplicar la nueva migración con el procedimiento habitual y regenerar Prisma. Hacer backup según el procedimiento del entorno. La PR no aplica migraciones ni cambia un despliegue.
2. Mantener `AUTH_SECRET` fuerte y estable para las sesiones existentes y firmas de consentimiento. No compartirlo con ChatGPT.
3. Completar `OAUTH_MCP_ISSUER` con el origin HTTPS canónico (sin path), `OAUTH_MCP_CLIENT_ID` con un identificador público elegido y `OAUTH_MCP_REDIRECT_URIS` con la URL de callback exacta indicada por ChatGPT. No usar comodines.
4. En la conexión personalizada, indicar `/api/mcp`, autenticación OAuth y el mismo client ID; dejar el secret vacío. Copiar la callback de esa interfaz. El servidor anuncia RFC9207 y añade `iss` a las respuestas de autorización; por eso es compatible con la callback estable documentada `https://chatgpt.com/connector_platform_oauth_redirect`, si esa es la que muestra/usa el cliente.
5. Configurar la conexión inicialmente con `buckets:read`. Pedir `buckets:read buckets:write` sólo si se quieren modificaciones. Es el servidor quien vuelve a verificar el scope antes de ejecutar cada tool; ocultar tools no sería suficiente.
6. Hacer la vinculación y comprobar lectura, cancelación, expiración, refresh, permiso insuficiente y revocación. No introducir tokens en URLs, screenshots, logs ni archivos versionados.

Configuración incompleta o inválida deshabilita OAuth. Sólo se permite HTTP para localhost/loopback fuera de producción. El reverse proxy debe preservar el dominio HTTPS público y no interponer un login interactivo delante de los endpoints que ChatGPT consulta. No permitir caché de autorización/token/revocación. No cambiar configuraciones de red sin revisar el entorno.

La frontera de confianza de `/oauth/authorize` es el `Host` HTTP conservado por el ingress: debe coincidir exactamente con el host y puerto del issuer configurado. Next standalone puede reconstruir `request.url` con un hostname/puerto interno; esa URL no determina el origen público. No se usan `Forwarded`, `X-Forwarded-Host` ni `X-Forwarded-Proto` para aprobar un host o construir destinos. Un host ajeno vuelve al issuer antes de consultar la sesión o emitir cookies. El ingress debe servir el issuer por HTTPS y conservar `Host`; este cambio no habilita confianza global en proxies ni modifica la red. Sin cabecera `Host`, los llamadores directos de `Request` se verifican por el host de su URL.

Las páginas OAuth usan `Referrer-Policy: strict-origin`: conserva el `Origin` del formulario POST nativo sin enviar paths ni queries como referrer. `no-referrer` convierte ese `Origin` en `null` y rompe consentimiento y revocación. Las respuestas del protocolo mantienen `no-referrer`. El backend sigue rechazando `Origin` ausente, `null` o ajeno, y conserva la firma, expiración, vínculo al usuario y nonce CSRF. CI ejecuta formularios reales de Chromium contra páginas y handlers con sesión/almacenamiento simulados; no conecta cuentas financieras reales ni sustituye la prueba manual final en ChatGPT.

## Rutas

- `/.well-known/oauth-protected-resource` y `/.well-known/oauth-protected-resource/api/mcp`
- `/.well-known/oauth-authorization-server`
- `/oauth/authorize`: valida cliente/callback/PKCE/resource, autentica en Buckets y abre consentimiento
- `/oauth/token`: intercambio de código y refresh con formulario URL-encoded
- `/oauth/revoke`: RFC7009, invalida toda la familia del token del cliente
- `/oauth/connections`: el dueño de la cuenta puede ver y revocar grants desde Buckets

No asumir que desconectar en ChatGPT llama automáticamente a `/oauth/revoke`; la revocación desde Buckets funciona de forma independiente.

## Protección y ciclo de vida

- Códigos aleatorios de un solo uso, 5 minutos, ligados a callback exacta, cliente, recurso, usuario y S256 PKCE.
- Access tokens opacos de 15 minutos y refresh tokens rotativos con familia de duración máxima 30 días. Se guardan hashes SHA-256, nunca tokens en claro.
- Rotación, replay y revocación se serializan con un bloqueo PostgreSQL sobre el grant. Reutilizar un código con el verificador correcto o un refresh usado revoca su familia, incluyendo access tokens.
- El consentimiento utiliza firma, expiración, nonce, cookie HttpOnly/SameSite y vínculo al usuario, además de control de Origin. Las páginas no se pueden embeber en iframes y no envían referrer.
- Las consultas de negocio siguen ligadas al `User.id` del token. Los nueve tools de lectura están en una allow-list explícita; el resto requiere escritura. Todo nuevo tool falla cerrado como escritura.
- La autorización perdida produce 401 con discovery; el scope insuficiente produce 403 con `WWW-Authenticate` y metadata MCP.
- Aplicar límites por IP en el reverse proxy que realmente conoce y normaliza la IP del cliente; no confiar en `X-Forwarded-For` enviado directamente por el usuario. Esta PR limita el tamaño de formularios, pero no implementa un contador global de baja capacidad que un anónimo pueda agotar para bloquear a todos los usuarios.
- No hay tareas de limpieza de grants expirados en esta PR. Retener los refresh usados durante la vida de su familia permite detectar replay. La futura limpieza sólo debe eliminar familias expiradas/revocadas bajo la política de retención del entorno.

## Verificación antes de habilitar

Ejecutar `npx prisma generate`, `npm run typecheck`, `npm run lint` y `npm run test:run` con PostgreSQL de prueba aislado. Las pruebas nuevas incluyen callback/resource/client inválidos, PKCE, expiración, replay concurrente, revocación y límites read/write. La PR hacia `staging` ejecuta `Deploy to Staging / Validate Staging Build` (PostgreSQL 17, generación/migración, typecheck, lint, tests y build); el job de despliegue no corre para pull requests.

Se requiere una prueba manual con MCP Inspector y ChatGPT en el entorno desplegado. Las pruebas automatizadas no prueban la configuración real de proxy, los ajustes de ChatGPT ni una vinculación real. No fusionar/desplegar como consecuencia automática de crear la PR.

Referencias: [autenticación de OpenAI](https://developers.openai.com/plugins/build/auth), [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [OAuth security BCP](https://www.rfc-editor.org/rfc/rfc9700.html), [revocación](https://www.rfc-editor.org/rfc/rfc7009.html).
