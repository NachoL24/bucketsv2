# Buckets — Deploy Staging Self-Hosted

> Estado: **firmado por CTO — decisiones incorporadas**
> Versión: 2.0
> Fecha: 2026-06-07
> Autor: CTO
> Documentos hermanos: `01-architecture-spec-v1.md`, `02-hito-0-bootstrap.md`

**Changelog v2.0 (CEO 2026-06-07)**
- DB de staging movida a Neon (branch staging del mismo proyecto free). Se elimina el contenedor Postgres del docker-compose.
- Builds movidos a GitHub Actions cloud. La notebook solo pullea la imagen ya construida desde GHCR y la corre.
- Migraciones Prisma ahora las corre el runner contra Neon (branch staging) antes de hacer el pull de la imagen nueva.
- Sección de riesgos actualizada: se elimina la mitigación de pg_dump (Neon hace snapshots diarios automáticos); se agregan gotchas de latencia a Neon y dependencia de internet para la DB.
- Nota de homelab: con DB fuera y builds en CI, la notebook queda con ~4 GB libres.
- Tabla de paridad actualizada para reflejar que Postgres es ahora idéntico entre staging y prod (ambos Neon).

---

## TL;DR

La notebook de staging escucha pushes de GitHub a través de un runner local (GitHub Actions self-hosted). Cuando detecta un push a la branch `staging`, el runner corre las migraciones de Prisma contra Neon (branch staging), baja la imagen Docker ya construida por CI desde GHCR, y levanta los contenedores. El CEO nunca necesita abrir esa notebook para desplegar — el proceso es 100% automático desde el `git push`. SSH sobre Cloudflare Tunnel queda disponible como fallback manual si algo falla.

La notebook **no compila nada**. Eso es trabajo del CI en la nube.

---

## 1. Estrategia de despliegue: por qué GitHub Actions self-hosted runner

Hay cuatro opciones reales. Las evaluamos en contexto:

### Opción A — GitHub Actions self-hosted runner (RECOMENDADA)

Un proceso liviano (`actions-runner`) corre permanentemente en la notebook de staging. GitHub le hace un `POST` (outbound, nunca inbound) cuando hay un evento en el repo. El runner descarga el job, lo ejecuta localmente, y listo.

**Por qué es la mejor opción para este setup:**
- La notebook de staging está siempre prendida → el runner siempre está disponible.
- La notebook de desarrollo NO necesita estar prendida → el deploy lo dispara GitHub, no el dev.
- No exponés SSH a internet; el runner se conecta a GitHub, no al revés.
- Reutiliza el mismo CI que ya tenés (`.github/workflows/ci.yml`). Solo agregás un job más para staging.
- GitHub Actions es gratis para repos privados con runners propios.
- Es el estándar de la industria para self-hosted; hay documentación excelente.

**Tradeoffs honestos:**
- Si la notebook de staging se cuelga o el runner se cae, los deploys se acumulan en GitHub hasta que el runner vuelva.
- Requiere instalar y configurar el runner una vez en la notebook (20-30 min).

### Opción B — Watchtower + Docker Hub

Watchtower es un contenedor que monitorea Docker Hub y, cuando detecta una imagen nueva, la baja y reinicia los contenedores.

**Por qué no:**
- Requiere pushear la imagen Docker a un registry externo (Docker Hub o GHCR) desde algún lugar. Ese "algún lugar" es el problema: si la notebook de dev no está prendida, ¿quién buildea y pushea? Necesitarías GitHub Actions de todas formas para el build — y en ese punto ya tenés 80% de la opción A.
- Agrega latencia (build en GitHub → push a registry → Watchtower detecta → pull → restart).
- Más piezas móviles para pocos beneficios concretos.

**Cuándo conviene:** cuando tenés múltiples máquinas que tienen que actualizar la misma imagen. Para una sola notebook, es overhead innecesario.

### Opción C — Webhook receiver + script

Un script liviano (ej. un endpoint Flask de 20 líneas) escucha en la notebook y ejecuta `git pull && docker compose up`. GitHub lo llama vía webhook.

**Por qué no:**
- Tenés que exponer un puerto a internet (aunque sea via Cloudflare Tunnel) solo para recibir el webhook.
- Si el script falla silenciosamente, no te enterás fácil.
- GitHub Actions self-hosted runner ya es exactamente esto, pero battle-tested, con logs, con reintentos, con notificaciones.

### Opción D — SSH manual (`git pull` + restart)

La solución artesanal. Entrás por SSH, tirás `git pull`, corres las migraciones, reiniciás docker compose.

**Cuándo tiene sentido:** como fallback cuando la automatización falla, o para intervenciones de emergencia. No como flujo principal, porque te ata a estar vos disponible cada vez que querés desplegar.

---

## 2. Cómo corre la app en la notebook: Docker Compose

### Por qué Docker y no instalación directa

Con **instalación directa** (Node + Redis instalados en el OS), el setup es simple, pero:
- Contamina el OS con versiones específicas de Node y librerías.
- Si cambiás la versión de Node en el proyecto, tenés que actualizarla en todos lados.
- No hay separación de red entre servicios.
- Más difícil de reproducir cuando la notebook muere y tenés que armar otra.

Con **Docker Compose** tenés:
- Cada servicio (app, redis) en su contenedor aislado.
- Un solo archivo `docker-compose.staging.yml` que describe todo el entorno.
- Fácil de levantar completo con `docker compose up -d`.
- La imagen ya construida es la misma que fue testeada en CI → paridad real entre lo que CI probó y lo que corre en staging.
- Si la notebook staging muere, en 10 minutos la levantás en otra máquina.

### Compose en staging vs prod

| Componente | Staging (notebook) | Producción (Fly) |
|---|---|---|
| App Node | Imagen Docker desde GHCR | Fly machine (misma imagen) |
| Postgres | **Neon — branch `staging`** | **Neon — branch `main`/prod** |
| Redis | No requerido para recurrentes web | Upstash cuando Telegram/BullMQ lo necesite |

**Decisión sobre Redis en staging:** no se levanta durante el Hito 2 web. Si Telegram incorpora BullMQ, Redis local sigue siendo la opción de staging: es liviano (~10–30 MB idle), no guarda datos financieros y evita otra dependencia de red para dogfooding.

### Por qué Neon en staging (no Postgres local en Docker)

La decisión anterior tenía Postgres local. Cambió por tres razones concretas:

1. **Paridad real con prod**: prod es Neon. Tener Postgres local en Docker exponía diferencias sutiles (connection pooling, comportamiento serverless de Neon, versión exacta del motor) donde se podían esconder bugs de deploy que solo aparecerían en prod.
2. **Backups automáticos sin costo operativo**: el CEO usa staging como dogfooding real con sus datos financieros reales. Neon hace snapshots diarios automáticos en el plan free. Con Postgres local, eso requería armar un cron de `pg_dump`, subirlo a algún lado, y monitorear que funcionara. Complejidad innecesaria.
3. **Alivia la notebook**: saca ~80–150 MB de RAM de Postgres en idle.

**Gotcha crítico de latencia**: la notebook está en casa (Argentina). Neon no tiene región en Argentina. Cada query hace el viaje app(casa)→Neon(cloud), ida y vuelta ~150–200 ms. Para 2–3 usuarios en dogfooding esto es completamente tolerable. Si necesitás debuggear algo que requiere cientos de queries por segundo, usá la DB de tests local (Postgres en Docker para el entorno de tests) — no staging.

**Gotcha de conectividad**: si el router de casa se cae, staging pierde la DB. Con Postgres local esto no pasaba. El tradeoff es aceptado: la data está más segura, la disponibilidad depende de internet.

### Restart policies para sobrevivir reboots

Todos los servicios en `docker-compose.staging.yml` deben tener:

```yaml
restart: unless-stopped
```

Esto significa: el contenedor se reinicia si se cae o si el OS se reinicia, EXCEPTO si vos lo detuviste explícitamente con `docker compose stop`. Con esto, si la notebook de staging sufre un corte de luz y vuelve, Docker levanta todo solo sin que toques nada.

Para que Docker mismo arranque al inicio del OS:

```bash
sudo systemctl enable docker
```

Eso ya viene así por defecto en la mayoría de distros, pero conviene verificarlo.

### Recursos en 6 GB de RAM

El hardware real es i5 2016, 6 GB RAM. El stack en idle ocupa:

| Servicio | RAM estimada en idle |
|---|---|
| Redis 7 (Docker) | ~10–30 MB |
| Next.js Node (con BullMQ) | ~150–350 MB |
| SO + runner de GitHub | ~500–800 MB |
| **Total** | **~660 MB – 1.18 GB** |

Mucho más holgado que antes (sin Postgres ni build de Next.js en la notebook). Con 5–10 usuarios concurrentes (caso dogfooding), Node puede subir a 400–500 MB. Sin problema.

---

## 3. Flujo end-to-end completo

Desde el `git push` hasta la app actualizada en el celu.

### Precondiciones (setup ya hecho, ver §8)

- La notebook de staging tiene Docker, Docker Compose y el GitHub Actions runner instalados.
- El runner está registrado en el repo y escuchando la branch `staging`.
- `docker compose up -d` ya está corriendo con la versión anterior.
- Cloudflare Tunnel está activo y apunta al puerto 3000 de la notebook.
- La imagen de producción se buildea en el job `build` (runs-on: ubuntu-latest), se pushea a GHCR, y el job `deploy` (runs-on: self-hosted) la toma desde ahí.

### El flujo paso a paso

```
[Notebook de dev]               [GitHub Actions cloud]          [Notebook staging]

git push origin staging  ──►   Job "build" (ubuntu-latest)
                                - docker build
                                - docker push ghcr.io/...
                                         │
                                         ▼
                               Job "deploy" (self-hosted)
                               en el runner de la notebook
                                         │
                                         ▼
                               [Copia env file]
                               cp /opt/buckets/staging.env .env.local
                                         │
                                         ▼
                               [Corre migraciones]             ──►  Neon (branch staging)
                               docker run --rm app-image
                               npx prisma migrate deploy
                               (contra DATABASE_URL de staging)
                                         │
                                    Migración OK
                                         │
                                         ▼
                               [Pull imagen nueva]             ──►  GHCR → imagen local
                               docker compose pull
                                         │
                                         ▼
                               [Restart sin build]
                               docker compose up -d
                               (usa la imagen ya bajada)
                                         │
                                         ▼
                               [Smoke test]
                               curl localhost:3000/api/health
                                         │
                                         ▼
                               Job exitoso
                                                    ─────────────────────────────────►
                                                    Tunnel Cloudflare activo
                                                    https://staging.buckets.zaos.com
                                                         │
                                                         ▼
                                                    [CEO en el celu]
                                                    App actualizada
```

### El workflow de GitHub Actions

Archivo: `.github/workflows/deploy-staging.yml`

```yaml
name: Deploy to Staging

on:
  push:
    branches: [staging]

env:
  REGISTRY: ghcr.io
  IMAGE_NAME: ${{ github.repository }}/buckets-staging

jobs:
  build:
    runs-on: ubuntu-latest   # build ocurre en la nube, no en la notebook
    permissions:
      contents: read
      packages: write

    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Log in to GHCR
        uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - name: Build and push image
        uses: docker/build-push-action@v5
        with:
          context: .
          push: true
          tags: ghcr.io/${{ env.IMAGE_NAME }}:staging-${{ github.sha }},ghcr.io/${{ env.IMAGE_NAME }}:staging-latest

  deploy:
    runs-on: self-hosted   # <-- el runner en la notebook
    needs: build
    environment: staging

    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Copy env file
        run: cp /opt/buckets/staging.env .env.local
        # El .env.local de staging vive en la máquina, no en el repo

      - name: Log in to GHCR
        uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - name: Run DB migrations
        run: |
          docker run --rm \
            --env-file /opt/buckets/staging.env \
            ghcr.io/${{ env.IMAGE_NAME }}:staging-${{ github.sha }} \
            npx prisma migrate deploy
        # La migración corre contra la branch Neon de staging (DATABASE_URL en staging.env)
        # Si falla, el workflow se detiene y la versión anterior sigue corriendo

      - name: Pull and restart
        run: |
          export IMAGE_TAG=staging-${{ github.sha }}
          docker compose -f docker-compose.staging.yml pull
          docker compose -f docker-compose.staging.yml up -d
        # Sin --build: la notebook no compila nada

      - name: Smoke test
        run: |
          sleep 5
          curl --fail http://localhost:3000/api/health
```

> **Registry elegido: GitHub Container Registry (GHCR).** Es el natural para un repo en GitHub: se autentica con el mismo `GITHUB_TOKEN` del workflow sin configurar secretos adicionales, gratis para repos privados con GitHub Free/Pro, y las imágenes viven en el mismo ecosistema que el repo y las Actions. Docker Hub es la alternativa obvia pero requiere crear un token separado. GHCR no tiene esa fricción.

> **Nota sobre el primer deploy:** Si la app no está corriendo todavía (es el primer deploy), el paso de migración usa `docker run --rm` directamente (no `docker compose exec`), así que no depende de que haya un contenedor `app` ya levantado. Es la ventaja de correr migraciones desde la imagen misma y no desde dentro del compose.

### El manejo de migraciones en detalle

Este punto merece atención especial porque **una migración mal aplicada puede romper la DB de staging** (que ahora tiene data real de dogfooding en Neon).

El flujo es:
1. CI buildea la imagen (incluye el schema de Prisma actualizado).
2. El runner en la notebook hace `docker run --rm` con esa imagen y corre `npx prisma migrate deploy` contra la branch Neon de staging.
3. Si la migración falla → el workflow se detiene. El runner NO hace el pull ni el restart. La versión anterior sigue corriendo contra la DB tal como estaba.
4. Si la migración pasa → `docker compose pull` baja la nueva imagen y `docker compose up -d` reinicia el contenedor `app`.

Reglas:

1. **Siempre correr `prisma migrate deploy`, nunca `prisma migrate dev`** en staging. La diferencia: `migrate dev` puede generar migraciones nuevas; `migrate deploy` solo aplica las pendientes. En staging querés el segundo.

2. **El orden importa:** primero migraciones, luego restart del contenedor. Si reiniciás primero y la nueva versión del código espera tablas que no existen todavía, la app explota.

3. **Si la migración falla**, el workflow se detiene ahí (exit code distinto de 0). No hay downtime.

4. **Migraciones destructivas** (DROP COLUMN, cambio de tipo de dato): en staging con Neon, los datos son reales de dogfooding. Tratalas con el mismo cuidado que en prod: primero deprecar, luego borrar. Neon tiene branching — si tenés dudas sobre una migración destructiva, probala en una branch temporal de Neon antes de correrla en la branch staging.

5. **`DATABASE_URL` en el `staging.env`** debe apuntar a la branch `staging` de Neon (pooled URL si usás connection pooling, directa si no). La branch de prod es independiente — nunca el mismo connection string.

---

## 4. Diferencias staging vs prod (paridad razonable)

La paridad perfecta entre staging y prod es cara de mantener y no es el objetivo. El objetivo es que "si algo roto en staging, también lo estaría en Fly" y "si funciona en staging, probablemente funciona en Fly". Eso es razonable para un dev solo.

| Aspecto | Staging (notebook) | Producción (Fly + Neon) | Riesgo de divergencia |
|---|---|---|---|
| App Node | Imagen Docker desde GHCR | Fly machine (misma imagen) | **Ninguno: es la misma imagen** |
| Postgres | **Neon branch `staging`** | **Neon branch prod** | **Mínimo: mismo engine, mismo plan, mismo proveedor** |
| Redis | Docker local (Redis 7) | Upstash (Redis 7 compatible) | Bajo: mismo protocolo |
| Secrets | Archivo `/opt/buckets/staging.env` en disco | `fly secrets set` | Bajo en código, importante en ops (no commitear el `.env`) |
| TLS / HTTPS | Cloudflare Tunnel | Fly TLS nativo | Bajo: el código no maneja TLS directamente |
| DNS / dominio | `staging.buckets.zaos.com` | `buckets.zaos.com` | Irrelevante para el código |
| Backups DB | **Neon snapshots automáticos diarios** | Neon snapshots automáticos diarios | **Sin divergencia** |
| Latencia DB | ~150–200 ms/query (notebook→Neon cloud) | ~20–50 ms (Fly gru → Neon) | Real, pero tolerable para dogfooding 2-3 usuarios |
| Cold start | No aplica (siempre arriba) | Aplica en beta | Bajo: en staging no medís cold start; está bien |
| Scheduler web | Cron de la notebook hace POST autenticado a `/api/internal/materialize-reminders` | Scheduler externo cada minuto hace el mismo POST | Sin Redis en este hito |
| `DATABASE_URL` | Neon branch staging (pooled URL) | Neon branch prod (pooled URL) | Esperado, gestionado via env |

La tabla anterior refleja una mejora significativa respecto al diseño original: antes había cuatro fuentes de divergencia entre staging y prod (versión de Postgres, backups, connection pooling de Neon, imagen del build). Con este diseño quedan dos menores (Redis local vs Upstash, latencia de DB).

---

## 5. Promoción de staging a prod: estrategia de branches

### Scheduler de recordatorios web (Hito 2)

Mientras los recordatorios se confirman desde la web, no se levanta Redis ni
BullMQ. La notebook de staging ejecuta cada minuto un cron que hace `POST` a
`/api/internal/materialize-reminders` con `Authorization: Bearer $CRON_SECRET`.
`CRON_SECRET` vive únicamente en `/opt/buckets/staging.env`; nunca se agrega al
repo ni a comandos copiados en documentación. El endpoint materializa de forma
idempotente en Postgres y responde solo el contador creado. Telegram/BullMQ
entra después, cuando haga falta entregar mensajes proactivos.

**Producción Fly:** `fly.toml` no programa cron. En cada alta de producción se
provisiona un scheduler HTTP externo de un minuto contra
`https://buckets.zaos.com/api/internal/materialize-reminders`, con el header
`Authorization: Bearer …`. El operador configura `CRON_SECRET` como secreto de
Fly y como secreto del scheduler; el valor nunca se escribe en el repo, logs ni
documentación. El scheduler debe alertar ante respuestas no-2xx. Así el deploy
no se considera completo hasta verificar una respuesta 200 del endpoint.

### El modelo de dos branches

```
feature/xxx  ──►  staging  ──►  main
                    │              │
                    ▼              ▼
             notebook staging   Fly.io prod
```

- **`staging`**: branch de integración. Cualquier push a `staging` buildea en CI, pushea imagen a GHCR, y despliega a la notebook. Acá el CEO usa la app desde el celu (dogfooding real).
- **`main`**: branch de producción. Cualquier merge a `main` corre el CI existente y despliega a Fly.io.

### El flujo de trabajo diario

1. Desarrollás en `feature/nueva-cosa` (o directo en una branch corta).
2. Cuando querés probar en staging: `git push origin feature/nueva-cosa:staging` o `git merge feature/nueva-cosa` en la branch `staging` y pushás.
3. CI buildea la imagen, la pushea a GHCR, el runner en la notebook la baja y reinicia.
4. Usás la app desde el celu. Todo bien.
5. Cuando estás satisfecho: `git checkout main && git merge staging && git push origin main`.
6. GitHub Actions corre el CI completo (lint + tests + `fly deploy`).

### Qué NO hacer

- No mergear directo de `feature/*` a `main` sin pasar por staging, al menos durante el período de dogfooding. El punto de tener staging es que lo usás vos primero.
- No usar `staging` como branch de desarrollo (commits intermedios rotos). `staging` debe estar siempre en estado deployable.

---

## 6. Acceso SSH sin IP pública: Cloudflare Tunnel o Tailscale

La notebook de staging está en tu red doméstica. No tiene IP pública fija. Dos opciones para acceder por SSH desde cualquier lugar:

### Opción A — Cloudflare Tunnel + SSH over Tunnel (RECOMENDADA para este setup)

Ya vas a tener Cloudflare Tunnel corriendo para exponer la web app. El mismo tunnel puede tunelizar SSH.

**Cómo funciona:**
- Configurás un servicio en `~/.cloudflared/config.yml` que expone SSH en un subdominio (ej. `ssh.staging.buckets.zaos.com`).
- Desde la notebook de dev, instalás `cloudflared` y conectás con:

```bash
ssh -o ProxyCommand="cloudflared access ssh --hostname ssh.staging.buckets.zaos.com" usuario@ssh.staging.buckets.zaos.com
```

O, más cómodo, en `~/.ssh/config`:

```
Host staging-notebook
  HostName ssh.staging.buckets.zaos.com
  User ubuntu
  ProxyCommand cloudflared access ssh --hostname %h
```

Y simplemente `ssh staging-notebook`.

**Seguridad:** Cloudflare Access puede requerir autenticación (Google OAuth, etc.) antes de dejar pasar el SSH. Gratis en el plan zero trust de Cloudflare.

**Tradeoff:** más pasos de configuración inicial. Una vez configurado, es sólido.

### Opción B — Tailscale

Tailscale crea una VPN mesh entre todos tus dispositivos. Instalás el agente en la notebook de staging y en tu notebook de dev, y podés hacer SSH a la IP privada de Tailscale (ej. `100.x.x.x`) desde cualquier lugar.

```bash
ssh usuario@100.x.x.x
```

**Pro:** más simple de entender y configurar. `tailscale up` en cada máquina y listo.
**Contra:** es un servicio externo adicional. El plan free de Tailscale permite hasta 3 usuarios y 100 dispositivos — más que suficiente.

**Recomendación:** si ya tenés Cloudflare Tunnel, lo extendés para SSH. Si empezás desde cero y querés lo más rápido, Tailscale es más simple.

### El fallback manual paso a paso

Cuando el runner de GitHub falla y necesitás desplegar a mano:

```bash
# 1. Conectarse a la notebook staging
ssh staging-notebook

# 2. Ir al directorio del proyecto
cd /opt/buckets/app

# 3. Correr migraciones manualmente contra Neon staging
docker run --rm \
  --env-file /opt/buckets/staging.env \
  ghcr.io/TU_ORG/buckets/buckets-staging:staging-latest \
  npx prisma migrate deploy

# 4. Pull de la imagen nueva
docker compose -f docker-compose.staging.yml pull

# 5. Restart sin build
docker compose -f docker-compose.staging.yml up -d

# 6. Verificar
curl http://localhost:3000/api/health
docker compose -f docker-compose.staging.yml logs --tail=50 app
```

---

## 7. Riesgos y gotchas del setup self-hosted

### Riesgo 1 — Corte de luz (ALTO)

La notebook de staging está en casa. Los cortes de luz son reales.

**Qué pasa:** la notebook se apaga. La app deja de estar disponible. Cuando vuelve la luz, el OS reinicia, Docker arranca automáticamente (si tenés `restart: unless-stopped` y `systemctl enable docker`), y la app vuelve sola.

**El tiempo de inactividad:** lo que tarde la notebook en bootear (1–3 min normalmente). Para dogfooding personal, totalmente aceptable.

**Mitigación opcional:** UPS (batería de backup). Un UPS básico de 600VA (~$30–50 USD en Argentina) da 15–30 minutos de autonomía — suficiente para que vuelva la luz en un corte corto.

**Lo que NO hay que hacer:** intentar hacer que la app sea "resiliente a cortes de luz" a nivel de software. El problema es físico; la solución es física (UPS) o aceptar el downtime.

### Riesgo 2 — La notebook de staging se cuelga o se corrompe (MEDIO → BAJO)

Hardware de 2016. Puede fallar el disco, la RAM, o simplemente el OS se corrompe.

**Qué cambió con este diseño:** el riesgo de perder datos bajó significativamente. La DB vive en Neon, no en un volumen Docker en la notebook. Si la notebook muere, la data de dogfooding está intacta en Neon. Solo perdés el tiempo de armar una máquina nueva (30–60 min con el Dockerfile y el compose en el repo).

**Lo que todavía podés perder:** el archivo `/opt/buckets/staging.env` con las variables de entorno. Guardalo en un password manager (1Password, Bitwarden). Si lo perdés, lo regenerás desde Neon y GHCR, pero es un dolor innecesario.

**El código está en GitHub:** si la notebook muere, no perdés código. La imagen más reciente está en GHCR. La DB está en Neon. Solo perdés el entorno local.

### Riesgo 3 — Latencia a Neon (MEDIO para dev, BAJO para dogfooding)

App(casa)→Neon(cloud): ~150–200 ms por query round-trip. Neon no tiene región en Argentina.

**Para dogfooding** (2–3 usuarios, operaciones de UI): completamente tolerable. Una carga de un gasto son 2–3 queries. El usuario percibe ~400–600 ms de latencia total (red + queries + render), que es normal para una app web.

**Para desarrollo local**: si estás haciendo pruebas que requieren muchas queries rápidas (tests de integración, debugging de N+1), usá una DB local. `docker compose -f docker-compose.local.yml up db` con un Postgres local está bien para eso. Staging no es tu entorno de tests unitarios.

**No escondas esta latencia en la UI de staging:** si ves que algo va lento, antes de optimizar el código verificá si es la latencia de red a Neon. `EXPLAIN ANALYZE` en la consola de Neon te da el tiempo real de ejecución de la query sin el viaje de red.

### Riesgo 4 — Dependencia de internet para la DB (NUEVO)

Con Postgres local, la app staging funcionaba aunque el router se cayera. Con Neon, si perdés internet, la app pierde la DB.

**Para dogfooding personal:** aceptado. La app tampoco tiene sentido sin internet (no llega desde el celu). El único escenario donde molesta es si querés testear algo desde la red local mientras el router está caído — improbable y de bajo impacto.

### Riesgo 5 — Cloudflare Tunnel se desconecta (BAJO-MEDIO)

El daemon `cloudflared` puede caerse. Si eso pasa, la web deja de ser accesible desde el celu, pero la app sigue corriendo localmente.

**Síntoma**: el celu no llega a la app, pero la notebook staging en sí está viva.

**Mitigación:**
- Correr `cloudflared` como servicio de systemd con restart automático:

```bash
sudo cloudflared service install
sudo systemctl enable cloudflared
sudo systemctl start cloudflared
```

- Para diagnosticar: `systemctl status cloudflared` y `journalctl -u cloudflared -n 50`.

### Riesgo 6 — Seguridad de exponer algo desde casa (MEDIO)

Cualquier cosa que exponés a internet es una superficie de ataque. Cloudflare Tunnel es más seguro que abrir un puerto directo (no exponés tu IP, el tráfico pasa por Cloudflare), pero la app misma puede tener vulnerabilidades.

**Para este stage (dogfooding personal):**
- HTTPS válido via Cloudflare Tunnel: OK.
- Auth requerida para acceder a cualquier dato: OK (Auth.js lo maneja).
- No hay Postgres ni puertos de DB expuestos al host (la DB es Neon, no hay contenedor de DB).
- Redis no expuesto al host: verificar que el `docker-compose.staging.yml` no bindee el puerto 6379 con `0.0.0.0`.

### Riesgo 7 — Runner de GitHub acumula deploys fallidos (BAJO)

Si la notebook está offline cuando llegan varios pushes, el runner los encola. Cuando vuelve, los ejecuta todos en orden. Normalmente esto está bien — el último deploy gana. Si tenés dos migraciones pendientes, se aplican en orden cronológico.

**El edge case problemático:** si tenés una migración que rompe la DB y encima hay un build encima. Como el workflow aplica migraciones antes del pull, el daño se detecta temprano. Con Neon, además, podés hacer branching para probar la migración antes.

---

## 8. Checklist de setup inicial de la notebook de staging

Estos son los pasos ordenados para dejar la máquina lista la primera vez.

### Paso 1 — Instalar Linux Server

Recomendación: **Ubuntu 24.04 LTS Server** (no Desktop — el desktop consume RAM innecesariamente). Sin entorno gráfico.

- Instalación mínima, sin paquetes extra.
- Crear usuario no-root (ej. `nacho`) con sudo.
- Configurar SSH key-based auth (deshabilitar password auth después de verificar que la key funciona).

### Paso 2 — Instalar Docker y Docker Compose plugin

```bash
# Método oficial de Docker (no el docker.io de apt, que suele ser viejo)
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# Cerrar sesión y volver a entrar para que el grupo tome efecto
docker --version
docker compose version
```

Habilitar Docker al inicio:
```bash
sudo systemctl enable docker
```

### Paso 3 — Instalar cloudflared y configurar el Tunnel

1. Descargar e instalar `cloudflared` (paquete `.deb` de la página oficial de Cloudflare).
2. Autenticar: `cloudflared tunnel login` (abre una URL para autorizar con tu cuenta Cloudflare).
3. Crear el tunnel: `cloudflared tunnel create buckets-staging`.
4. Configurar `~/.cloudflared/config.yml` con los servicios (web en puerto 3000, SSH en puerto 22).
5. Crear el DNS CNAME en Cloudflare apuntando al tunnel.
6. Instalar como servicio de systemd.

### Paso 4 — Instalar el GitHub Actions runner

1. En GitHub, ir a `Repositorio → Settings → Actions → Runners → New self-hosted runner`.
2. Elegir Linux x64.
3. Seguir las instrucciones que GitHub genera (4–5 comandos: descargar, configurar, registrar).
4. Al registrar, asignarlo al label `staging` para poder identificarlo en los workflows.
5. Instalar como servicio: `sudo ./svc.sh install && sudo ./svc.sh start`.

El runner corre como el usuario que lo instaló (ej. `nacho`), lo que significa que los comandos Docker no necesitan sudo si ese usuario está en el grupo `docker`.

### Paso 5 — Preparar el directorio de la app

```
/opt/buckets/
├── app/              # git clone del repo acá
└── staging.env       # variables de entorno (NUNCA en el repo)
```

Clonar el repo y hacer checkout de la branch `staging`.

No hay directorio `backups/` — Neon gestiona los backups automáticamente.

### Paso 6 — Configurar acceso a GHCR en la notebook

Para que el runner pueda hacer `docker pull` de imágenes privadas en GHCR:

```bash
# Crear un Personal Access Token (PAT) en GitHub con permiso read:packages
# Luego en la notebook:
echo "TU_PAT" | docker login ghcr.io -u TU_USUARIO --password-stdin
```

Hacer esto con el usuario que corre el runner (ej. `nacho`).

### Paso 7 — Crear la branch `staging` en Neon

1. Ir al panel de Neon → tu proyecto.
2. Crear una branch llamada `staging` a partir de `main`.
3. Copiar el connection string de la branch `staging` (pooled URL).
4. Ese connection string va en `DATABASE_URL` dentro de `/opt/buckets/staging.env`.

La branch `main` de Neon es para prod (Fly.io). La branch `staging` es exclusivamente para la notebook. Nunca mezclar las dos.

### Paso 8 — Crear `docker-compose.staging.yml` en el repo

Este archivo va commiteado en el repo (sin credenciales). Las credenciales viven en `/opt/buckets/staging.env` en la notebook.

```yaml
# docker-compose.staging.yml
services:
  redis:
    image: redis:7-alpine
    restart: unless-stopped
    # SIN ports: — no exponer al host

  app:
    image: ghcr.io/TU_ORG/buckets/buckets-staging:${IMAGE_TAG:-staging-latest}
    env_file:
      - /opt/buckets/staging.env
    ports:
      - "3000:3000"   # Solo el puerto de la app expuesto al host
    depends_on:
      - redis
    restart: unless-stopped
```

Diferencias clave con el compose anterior:
- No hay servicio `db`. Postgres es Neon, externo.
- No hay `build: context: .`. No se buildea nada acá.
- La imagen viene de GHCR, identificada por tag de git SHA.

### Paso 9 — Primer deploy manual

Una sola vez para romper el hielo (antes de que el workflow automático tome el control):

```bash
cd /opt/buckets/app
git pull origin staging

# Correr migraciones contra Neon staging
docker run --rm \
  --env-file /opt/buckets/staging.env \
  ghcr.io/TU_ORG/buckets/buckets-staging:staging-latest \
  npx prisma migrate deploy

# Levantar la app
docker compose -f docker-compose.staging.yml up -d
curl http://localhost:3000/api/health
```

### Paso 10 — Verificar el flujo automático

Hacer un cambio trivial en el código desde la notebook de desarrollo, pushear a `staging`, y verificar:
1. En GitHub Actions, que el job `build` pase y la imagen se pushee a GHCR.
2. Que el job `deploy` tome la imagen nueva y el runner en la notebook la baje y reinicie la app.

### Paso 11 — Configurar swap (opcional pero recomendado)

Con 1 TB de disco disponible, configurar swap previene OOM kills en situaciones de stress:

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
# Para que persista al reinicio:
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

4 GB de swap en SSD es invisible en condiciones normales y salva la notebook si hay un pico de memoria inesperado.

### Paso 12 — Documentar las variables de entorno

Guardar las variables de entorno de staging en un lugar seguro (1Password, Bitwarden). El archivo `/opt/buckets/staging.env` solo vive en la notebook — si la notebook muere, las variables de Neon las regenerás, pero el secreto de Auth.js y el token de Telegram necesitan atención manual.

---

## Nota: la notebook como homelab

Con la DB en Neon y los builds en CI, la notebook queda con ~4 GB libres en idle. Eso es suficiente para hostear otros proyectos además de Buckets: cada proyecto con su propio `docker-compose.yml` y su subdominio via el mismo Cloudflare Tunnel. Ejemplos: Gitea, Uptime Kuma, n8n, side projects propios.

Dos cosas a tener en cuenta:
- **Builds locales**: si algún proyecto requiere buildear en la notebook (no en CI), los picos de RAM pueden llegar a 1–2 GB por build. No correr dos builds simultáneos. El swap configurado en el Paso 11 ayuda.
- **Swap no es RAM**: el swap en SSD tiene latencia; sirve como seguro, no como expansión de capacidad real. Si la notebook empieza a usarlo seguido, revisar qué servicio está consumiendo memoria de más.

---

## Resumen de decisiones tomadas

| Decisión | Elección | Alternativa descartada |
|---|---|---|
| Mecanismo de deploy | GitHub Actions self-hosted runner | Watchtower, webhook custom, SSH manual |
| Runtime en staging | Docker Compose | Instalación directa en OS |
| Postgres en staging | **Neon branch staging** | ~~Docker local~~ (descartado: sin backups, sin paridad con prod) |
| Redis en staging | Docker local | Upstash (innecesario para este volumen) |
| Registry de imágenes | **GHCR (ghcr.io)** | Docker Hub (requiere token separado, mismo valor) |
| Builds Docker | **CI cloud (ubuntu-latest)** | ~~Notebook~~ (descartado: picos de 1-2 GB de RAM) |
| Migraciones Prisma | Runner en notebook via `docker run --rm` contra Neon staging | En CI antes del build (no tiene acceso a la DB de staging) |
| Acceso SSH remoto | Cloudflare Tunnel o Tailscale | Puerto SSH expuesto directamente |
| Branch de staging | `staging` (deploys automáticos) | Feature branches sin integración |
| Promoción a prod | Merge `staging` → `main` | Deploy directo desde feature |

---

*Documento siguiente: `04-hito-1-core.md` — cuentas, buckets, movimientos manuales.*
