# Revisión local de componentes reales

Desde la raíz del worktree:

```sh
node_modules/.bin/vite --config ui-review/vite.config.mjs --host 127.0.0.1 --port 4184 --strictPort
node ui-review/matrix.mjs
node ui-review/interactions.mjs
```

URL: http://127.0.0.1:4184/?screen=summary

Agregá `&inspect=1` para mostrar los selectores de revisión. El selector Vista cambia entre componentes de producción, incluidos los específicos de Android. Estado cambia las respuestas ficticias. No se inicia sesión, consulta una base ni envía un movimiento real. Las fixtures de saldos de Resumen coinciden con el piloto: ARS 1.200.000 + USD 800 en cuentas; patrimonio nominal ARS 1.045.000 + USD 800, equivalente ARS 2.045.000 o USD 1.636 a tasa de demo 1.250.

Las fixtures incluyen reglas, cuotas, recuperos, liquidaciones, movimientos y recordatorios poblados. Los adaptadores registran comandos ficticios; no validan una base real. Un renderizado correcto no prueba todos los controles internos ni los contratos de red. El estado de trabajo y pendientes está en `odd/tasks/frontend-visual-v3.md`.

Ambos servidores deben usar cachés distintas. Para A: `node_modules/.bin/vite --config ui-review/prototype.config.mjs --host 127.0.0.1 --port 4183 --strictPort`. No usar ambos roots con la caché Vite por defecto.

## Cierre local

Base visual A aceptada; pulido adicional diferido por el usuario. No despliegue ni APK. El menú de tres puntos usa el componente compartido AccountCard y Base UI Menu en portal. Web y Android conservan sus transportes; los callbacks nativos abren la acción correcta sobre la cuenta cargada.

QA final:457 pruebas en50 archivos;156 vistas/tema/tamaño;112 estados;104 acciones;56 recorridos secundarios;52 principales;8 menús;4 navegación;4 offline/sync;4 auditorías de Resumen. Scripts reproducibles: matrix.mjs, states.mjs, actions-check.mjs, secondary.mjs, interactions.mjs, account-menu-check.mjs, navigation-check.mjs, offline-check.mjs y summary-fidelity-qa.mjs. La matriz no sustituye las interacciones.

Los informes JSON y las capturas PNG se conservan localmente y se excluyen de Git. Los scripts y el resumen de resultados permiten repetir la verificación; las comparativas viven en evidence/fidelity. El adaptador de API registra comandos y simula respuestas; no es un ledger ni prueba saldos escritos en DB. Las rutas de auth/OAuth se muestran sin shell; formularios reales de OAuth se verifican además con seis pruebas de navegador y servidor simulado. No se autentica en cuentas reales ni usa el teléfono.
