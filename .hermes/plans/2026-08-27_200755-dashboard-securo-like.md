# Dashboard y renovación visual inspirada en Securo

> **For Hermes:** Implement only after the accounting/reconciliation contract is stable and approved for UI integration.

**Goal:** Reemplazar la interfaz básica actual por un dashboard financiero claro, denso y moderno, inspirado en la jerarquía visual de Securo pero adaptado al modelo de buckets y a la experiencia de Nacho.

**Architecture:** Mantener los componentes y rutas existentes de Next.js, empezando por una nueva composición del dashboard y un sistema visual consistente. El dashboard consumirá datos existentes y el nuevo bloque de reconciliación; no duplicará cálculos financieros en el frontend. La inspiración será funcional —sidebar, resumen, gráficos y actividad— sin copiar branding ni assets de Securo.

**Tech Stack:** Next.js 15, React 19, TypeScript, Tailwind CSS 4, shadcn/base UI existente, Recharts o SVG/CSS para visualizaciones, tRPC/React Query.

---

## Objetivo de experiencia

Al abrir la app, Nacho debe entender en menos de 10 segundos:

1. Cuánto dinero real tiene en ARS y USD.
2. Cuánto puede asignar o gastar libremente.
3. Qué deuda de tarjeta tiene y cuánto está cubierta.
4. Qué buckets están saludables y cuáles tienen faltantes.
5. Qué movimientos recientes cambiaron el estado.
6. Cómo evolucionó el patrimonio y el flujo mensual.

La UI debe priorizar claridad sobre cantidad de widgets.

---

## Dirección visual

Inspiración funcional: dashboard de Securo, con una estructura de aplicación financiera completa:

- Sidebar persistente en desktop.
- Navegación móvil inferior o drawer.
- Header compacto con período, moneda y acciones rápidas.
- Cards con jerarquía visual fuerte.
- Tablas/listas densas para movimientos.
- Gráficos sobrios, sin exceso de colores.
- Estados vacíos, loading y error diseñados.
- Dark mode y light mode consistentes.

No copiar literalmente la UI de Securo. Usar identidad propia de Buckets:

- color primario asociado a asignación/fondos;
- verde únicamente para disponible/saludable;
- rojo reservado para deuda, faltante y sobregasto;
- violeta o azul diferenciado para inversiones;
- ARS y USD siempre visibles como monedas separadas.

---

## Arquitectura de la pantalla principal

### Header

- Saludo/nombre opcional.
- Selector de período: este mes, mes anterior, rango.
- Selector de moneda de visualización, sin alterar saldos nominales.
- Botón primario `Registrar movimiento`.
- Acciones rápidas: asignar fondos, transferir, pagar tarjeta.

### Hero de salud financiera

Mostrar dos columnas por moneda:

```text
ARS
Dinero real       $4.858.126,72
Para asignar        $161.110,00
Comprometido      $4.697.016,72

USD
Dinero real          USD 5.210,22
Para asignar         USD 1.239,06
Comprometido         USD 3.971,16
```

Agregar badge de reconciliación:

```text
✓ Todo cierra
```

o:

```text
⚠ Revisar diferencia de $X
```

### Tarjetas de pago

Una card por tarjeta con:

- nombre;
- deuda total;
- cobertura firme;
- cobertura en otras monedas;
- faltante/excedente;
- barra de cobertura;
- vencimiento si está disponible;
- CTA `Cubrir faltante` o `Ver detalle`.

Nunca ocultar reservas multi-moneda dentro de un único número convertido.

### Salud de buckets

Grid o lista ordenada por prioridad:

- buckets con faltante primero;
- buckets próximos a agotarse después;
- buckets saludables al final;
- mostrar asignado, gastado y disponible;
- mostrar progreso mensual si hay objetivo;
- permitir `Asignar`, `Mover` y `Ver detalle`.

Ejemplo de estado:

```text
Cleo       ⚠ Faltan $100.000
Comida     68% usado · quedan $50.000
Salud      32% usado · quedan $119.999,95
```

### Patrimonio y flujo

Dos paneles:

1. Evolución de patrimonio neto con selector 30/90 días/12 meses.
2. Ingresos vs. gastos del período, separados por ARS/USD o convertidos solo para el gráfico.

La conversión debe indicar cotización de referencia usada.

### Actividad reciente

Lista compacta con:

- fecha;
- descripción;
- cuenta;
- bucket;
- tipo de movimiento;
- monto y moneda;
- indicador de tarjeta/reserva;
- link al detalle.

### Panel de reconciliación expandible

Por defecto resumido. Expandido muestra:

```text
Dinero real
Asignado
Reservas
Efectos de movimientos
Para asignar
Diferencia inexplicada
```

Si la diferencia no es cero, el panel debe ser visible y accionable.

---

## Navegación propuesta

Mantener las rutas existentes y mejorar su presentación:

- `/` — Dashboard.
- `/buckets` — Todos los buckets con filtros por moneda/estado.
- `/cuentas` — Cuentas reales y tarjetas.
- `/movimientos` — Ledger completo con filtros.
- `/recurrentes` — Movimientos recurrentes.
- `/reportes` — Patrimonio, ingresos/gastos y flujo.
- `/configuracion` — Preferencias, FX, autenticación y backup.

Sidebar desktop:

```text
Overview
Buckets
Cuentas
Movimientos
Reportes
Recurrentes
Configuración
```

---

## Plan de implementación visual

### Task 1: Inventario visual y tokens

**Files:**
- Read/modify: `src/app/globals.css`
- Read/modify: `src/components/ui/*`
- Create: `src/lib/design-tokens.ts` si resulta necesario

Definir spacing, radius, superficies, estados semánticos, tipografía y colores de moneda/estado. No meter colores específicos en cada componente.

### Task 2: Shell responsive

**Files:**
- Modify: `src/components/dashboard-nav.tsx`
- Modify: `src/app/(dashboard)/layout.tsx`
- Create: componentes de sidebar/header/mobile navigation si hace falta

Implementar sidebar desktop, header responsive y navegación móvil. Verificar keyboard navigation y focus visible.

### Task 3: Nuevo dashboard de información

**Files:**
- Modify: `src/components/dashboard-overview.tsx`
- Modify: `src/app/(dashboard)/page.tsx`
- Create: `src/components/dashboard/*`

Separar el dashboard en componentes pequeños:

- `financial-health-card.tsx`;
- `currency-summary-card.tsx`;
- `payment-card-card.tsx`;
- `bucket-health-list.tsx`;
- `net-worth-chart.tsx`;
- `cash-flow-chart.tsx`;
- `recent-activity.tsx`;
- `reconciliation-summary.tsx`.

No calcular balances a mano en estos componentes.

### Task 4: Integrar estados financieros reales

**Files:**
- Modify: tipos frontend y queries tRPC
- Modify: `src/components/dashboard/*`

Consumir overview y reconciliación. Agregar estados de loading, error, ausencia de cuentas, ausencia de buckets y diferencia inexplicada.

### Task 5: Mejorar buckets y cuentas

**Files:**
- Modify: `src/app/(dashboard)/buckets/page.tsx`
- Modify: `src/components/bucket-detail.tsx`
- Modify: `src/components/account-detail.tsx`

Mostrar nominal vs valuado, faltantes, reservas por moneda y acciones de cobertura sin esconder la complejidad.

### Task 6: Gráficos y responsive QA

**Files:**
- Tests de componentes relevantes.
- Playwright/e2e para viewport desktop y móvil.

Verificar:

- 390px de ancho;
- 768px;
- 1440px;
- dark/light mode;
- números largos en ARS;
- USD y ARS simultáneos;
- buckets negativos;
- overview con error de reconciliación.

### Task 7: Accesibilidad y performance

Validar:

- labels y landmarks;
- navegación por teclado;
- contraste;
- no depender solo del color;
- charts con resumen textual;
- no hacer queries duplicadas por card;
- no introducir cálculos financieros en componentes de presentación.

---

## Criterios de éxito

- La pantalla inicial muestra salud financiera, tarjetas, buckets problemáticos, actividad y patrimonio.
- ARS y USD no se mezclan de forma silenciosa.
- Un bucket negativo es visualmente inequívoco.
- Una reserva USD dentro de una deuda ARS queda desglosada.
- El usuario puede llegar a registrar un movimiento o cubrir un faltante en un click desde el dashboard.
- La UI funciona en móvil sin scroll horizontal.
- `npm run lint`, `npm run typecheck`, `npm test:run` y `npm run build` pasan.
- No se rompe ninguna ruta ni operación existente.

## Dependencia

Implementar primero el contrato de reconciliación y los estados financieros. La UI nueva debe consumir esos datos; no conviene diseñar cards definitivas alrededor del contrato actual opaco.
