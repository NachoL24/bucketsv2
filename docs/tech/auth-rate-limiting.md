# Límites compartidos de autenticación

Los contadores viven en `auth_rate_limits` de PostgreSQL. El incremento y la
renovación de cada ventana son un solo UPSERT; el reloj es el de la base de datos.
Todas las réplicas deben usar la misma base y `AUTH_SECRET`. Reiniciar una réplica
no reinicia los contadores. Rotar `AUTH_SECRET` cambia sus claves y reinicia las
cuotas; coordinar esa operación. No hay fallback a memoria si la base falla.

Se guardan únicamente HMAC SHA-256 de las claves, contador y vencimiento, sin
emails, IPs ni tokens. Cada request elimina hasta 1000 filas vencidas hace más de
un día. Sin tráfico no se ejecuta limpieza; programar el mismo DELETE si se
requiere eliminar filas durante períodos sin requests.

## Proxy de producción

`Request` no informa una dirección de peer autenticada en este runtime. Por eso
`X-Forwarded-For`, `X-Real-IP` y `CF-Connecting-IP` nunca determinan la identidad.
La integración exige un gateway controlado:

1. Generar un secreto aleatorio de al menos 32 caracteres y configurar
   `AUTH_RATE_LIMIT_PROXY_SECRET` tanto en el gateway como en la app. No usar
   prefijo `NEXT_PUBLIC_`, commitearlo ni incluirlo en logs.
2. El gateway debe **sobrescribir**, nunca reenviar, `X-Buckets-Proxy-Secret`
   con ese secreto y `X-Buckets-Client-IP` con una sola IP verificada. Si hay otro
   proxy adelante, configurar allí la lista explícita de peers confiables antes
   de usar su IP reportada. No copiar un header del cliente indiscriminadamente.
3. Restringir el origin a loopback/red privada o firewall del gateway. No enviar
   el secreto por conexiones sin TLS fuera de una red privada controlada.
4. Comprobar que los accesos al login web, mobile y OAuth pasan por el gateway.
   Con el secreto configurado, un request directo, secreto incorrecto, header
   ausente o IP inválida recibe rechazo temporal y nunca llega a verificar claves.
   Los preflights CORS no necesitan ese header del cliente: lo agrega el gateway.
5. Verificar dos fuentes distintas: agotar cinco intentos de una cuenta desde
   una fuente no debe impedir el login desde la otra. Verificar también reinicio
   y segunda réplica contra la misma base. Las pruebas automatizadas cubren esto.

La configuración de infraestructura no se aplica desde este PR. Mientras no se
configure el secreto se usa un bucket compartido `untrusted` por operación;
los headers del cliente no lo eluden. Ese modo permite desarrollo/staging, pero
puede limitar usuarios juntos y **no cumple la aceptación de producción de #112**.
No habilitar beta pública sin completar y verificar los pasos anteriores.

Las IPv6 se normalizan y agrupan por /64; las IPv4 mapeadas comparten su cuota
con IPv4. Los valores se validan con `node:net` antes de crear claves.

## Políticas (ventanas fijas de 15 minutos)

| Operación | Global | Fuente verificada | Fuente + identificador | Sin gateway |
| --- | ---: | ---: | ---: | ---: |
| Login web y móvil (cuota compartida) | 300 | 30 | 5 | 5 |
| Refresh móvil | 3000 | 120 | 10 | 100 |
| Vincular/desvincular Google | 100 | 15 | 5 | 5 |
| Token OAuth (code y refresh) | 3000 | 120 | — | 100 |
| Revocación OAuth | 1000 | 60 | — | 100 |

Refresh móvil tiene además una cuota de diez por hash de credencial, incluso
sin gateway. Nunca se bloquea una cuenta sólo por email entre distintas fuentes.
El límite global sigue siendo una protección de capacidad y puede afectar a
todos ante un ataque grande; sumar protección de volumen en el gateway.
Una ventana fija permite ráfagas alrededor de su frontera.

No existe todavía endpoint de reset de contraseña. Al incorporarlo debe tener
una política propia y respuesta uniforme, antes de habilitarlo públicamente.
El logout móvil conserva su idempotencia y capacidad de revocación.

Las respuestas móviles usan 429 con `Retry-After` o 503 ante falta de DB/proxy;
Auth.js y los formularios Google conservan su rechazo genérico de credenciales.
OAuth usa 429/503 con `Retry-After` y `Cache-Control: no-store`. El resultado es
independiente de la existencia de la cuenta. Los eventos `auth_rate_limit`
registran sólo operación, resultado y scope, sin excepciones/headers/payloads.
