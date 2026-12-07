# Cálculos del negocio: especificación para Go

Describe el comportamiento vigente en `130d50c`. El objetivo de la Fase B es dar **los mismos resultados** que la app actual; las mejoras van aparte.

## Casos de oro

`fixtures/*.json` contiene 120 casos. No están escritos a mano: [generate-fixtures.mjs](generate-fixtures.mjs) ejecuta las funciones JS reales.

```powershell
node backend/spec/generate-fixtures.mjs --check
```

Cada caso tiene `name`, `fn`, `input` y `expected`.

| Archivo | `fn` | Casos | Código de origen |
|---|---|---|---|
| `dates.json` | `businessDateKey`, `periodStartKey` | 12 | `dashboardFinancials.js` |
| `dashboard.json` | `dashboardFinancials` | 16 | `dashboardFinancials.js` |
| `bales.json` | `activeBale`, `baleSales`, `allocateBaleCollections`, `baleFinancials` | 20 | `baleFinancials.js` |
| `expenses.json` | `expenseSummary` | 3 | `expensePlanning.js` |
| `cash.json` | `cashReconciliation` | 6 | `cashReconciliation.js` |
| `alerts.json` | `buildAlerts`, `normalizeAlertSettings`, `reconcileAlertReads` | 43 | `alerts.js` |
| `pricing.json` | `baseRecommendedPrice`, `recommendedPrice`, `summarizePriceLines`, `priceMargin`, `normalizePricingRules`, `pricingPlan` | 20 | `pricing.js` |

Al leerlos en Go:

- El dinero va como texto decimal con dos cifras. Las cantidades, factores y porcentajes van como número (también `minimumPrice` y `maximumPrice` dentro de las reglas de precio).
- Un campo ausente equivale a cero, vacío o `false`.
- Los ids son textos cortos (`"old"`, `"cat-1"`), no UUID. Las funciones puras deben aceptar `string`.

## Reglas generales

**Dinero.** Usar decimal exacto o racional, nunca `float64`. Se suma y divide sin redondear y **se redondea una sola vez, al responder**, a dos decimales con la mitad alejándose de cero (igual que `round(numeric, 2)` de Postgres). Ejemplo: tres cobros de 3,333… suman `10.00`, no `9.99`. No devolver `-0.00`.

**Fecha del negocio.** Zona `America/Managua`, sin horario de verano.
- Un `timestamptz` se convierte a esa zona y se toma su fecha.
- Un `date` (`expense_date`, `purchase_date`) se usa tal cual, sin convertir.
- En Go, importar `time/tzdata` para no depender del sistema.

**Período** (`date` es la fecha de referencia). Intervalo cerrado `[inicio, date]`:

| Período | Inicio |
|---|---|
| `today` | `date` |
| `week` | Lunes de esa semana (el domingo pertenece a la semana que empezó seis días antes) |
| `month` | Día 1 del mes de `date` |

En SQL, para `timestamptz`: `>= inicio 00:00` y `< (date + 1) 00:00`, ambos en hora de Managua.

## De la base a los datos de entrada

Equivale a `mapSale` y `mapBale` de `PacaDataContext.jsx`.

**Venta**

| Campo | Valor |
|---|---|
| `balance` | `max(0, total - paid_amount)` |
| `estimatedProfit` | `total - estimated_merchandise_cost - delivery_cost` |
| `pieces` | Suma de `sale_items.quantity` |
| `items` | Una entrada **por asignación** (`sale_item_allocations`), con la cantidad de la asignación y el precio del artículo. Sin asignaciones, una entrada por artículo y sin `baleId` |
| `isArchived` | Hay `items` y **todos** son de pacas archivadas |
| `hasArchivedInventory` | **Algún** `item` es de una paca archivada |
| `lastPaymentAt` | Primero no nulo de: `last_additional_payment_at`, `second_payment_at`, `first_payment_at`, `sold_at` |
| `customerName` | Nombre del cliente o `Venta de mostrador` |

**Compra (paca)**

| Campo | Valor |
|---|---|
| `acquisitionTransport` | `transport_cost` |
| `currentRevenue` | Suma de `asignación.quantity * sale_items.unit_price` de esa paca, en todo el historial |
| `collectedAmount` | `allocateBaleCollections` |
| `status` | Archivada: `En archivo`. Con disponibles: `En venta`. Sin disponibles y con ventas: `Sin existencias`. Resto: `Sin inventario vendible` |

**Pagos de una venta.** Son tres fuentes: primer pago, segundo pago y `sale_additional_payments`. Contar solo montos mayores que cero y no usar `additional_paid_amount` en la suma, porque duplicaría los adicionales.

## Dashboard

Dependen del período:

| Campo | Fórmula |
|---|---|
| `ordersTotal` | Suma de `total` de ventas con `soldAt` en el período |
| `operatingExpenses` | Suma de gastos con `expenseDate` en el período, incluidos los asignados a una paca |
| `netResult` | Suma de `estimatedProfit` de esas ventas, menos `operatingExpenses` |
| `collected` | Pagos **recibidos** en el período, aunque la venta sea anterior |
| `cashCollected`, `transferCollected` | Lo mismo, por método. Tarjeta y otros solo suman en `collected` |

Muestran el estado actual, sin importar el período:

| Campo | Fórmula |
|---|---|
| `receivables` | Suma de `balance` de todas las ventas, incluidas las archivadas |
| `pendingDeliveries` | Ventas no archivadas, con envío y no entregadas |
| `inventoryValue` | Suma de `availablePieces * estimatedUnitCost` del inventario activo. El costo ya viene redondeado a 2 decimales desde `bale_inventory_pricing` |
| `monthlyExpenseReserve` | Suma de metas mensuales activas. Es presupuesto: no se resta de `netResult` |
| `baleInvestment` | Compra + transporte + otros gastos de la paca activa, o 0 |
| `availablePieces` | Suma de `inventory_summary.available_pieces` |
| `damagedPieces` | Suma de daños de pacas no archivadas |

Los dos últimos se calculan en `DashboardPage.jsx` y no tienen caso de oro.

Con una `date` pasada, los campos de estado **siguen siendo los de ahora**: la base no guarda su historia. El dashboard incluye pagos con hora posterior a la actual si son del mismo día; el arqueo no.

**Paca activa.** Solo entre las no archivadas:
1. La elegida, si existe, aunque esté agotada.
2. Si no, la más antigua con existencias, por `purchaseDate`, `createdAt` y `code`.
3. Si todas están agotadas, la más antigua.

## Compras (pacas)

**`allocateBaleCollections`.** Para cada venta:

```
proporción = total > 0 ? limitar(paidAmount / total, 0, 1) : 0
cobrado[paca] += cantidad * precio * proporción     (por cada item con paca)
```

`total` incluye el cobro de delivery, pero los `items` no. Por eso la parte del delivery no cuenta como recuperación. Ejemplo: total 1100 (400 de A, 600 de B y 100 de delivery), pagado 550 → A 200, B 300.

**`baleFinancials`**

| Campo | Fórmula |
|---|---|
| `investment` | Compra + transporte + otros gastos |
| `operatingExpenses` | Gastos con ese `baleId`. Los generales no cuentan |
| `revenue`, `collected` | `currentRevenue`, `collectedAmount` |
| `pending` | `max(0, revenue - collected)` |
| `target` | `investment + operatingExpenses + targetProfitAmount` |
| `investmentRemaining` | `max(0, investment - collected)` |
| `targetRemaining` | `max(0, target - revenue)` |
| `cashResult` | `collected - investment - operatingExpenses` |
| `result` | `revenue - investment - operatingExpenses` |
| `projectedProfit` | `result` + suma de `availablePieces * recommendedUnitPrice` de esa paca |
| `requiredAveragePrice` | `targetRemaining / availablePieces`, o 0 sin disponibles |

## Gastos del mes

`spent` es la suma de gastos del mes y `reserve` la de metas activas. `reserveRemaining = max(0, reserve - spent)`. La pantalla también muestra `estimatedProfit` de las ventas del mes menos `spent`.

## Arqueo de caja

```
collected  = pagos en efectivo con fecha en [startDate, endDate] y hora <= ahora
expected   = opening + collected + otherIncome - cashExpenses - otherOutflows
difference = counted - expected        (negativo: faltante; positivo: sobrante)
```

- `cashExpenses` solo incluye gastos con método `cash`.
- Los gastos `unknown` del período no se restan, se cuentan en `unknownExpenseCount` e **impiden guardar**.
- Las entradas se redondean a centavos antes de sumar.
- `save_cash_reconciliation` repite la fórmula en SQL. Los arqueos guardados son una foto y no se recalculan.

## Alertas

| Tipo | Condición | `revision` | Prioridad |
|---|---|---|---|
| `stock` | Recibió piezas alguna vez y `availablePieces <= stockLimit` | `empty` si es 0; si no, `low` | 0 vacío, 2 bajo |
| `delivery` | No archivada, con cliente, con envío, pagada, en `to_prepare` y con `deliveryHours` o más desde `soldAt` | `pending` | 1 |
| `debt` | Una por cliente con saldo, 24 h o más después de la referencia | `overdue-N` | 0 |
| `bale` | No archivada, 0 disponibles y con ventas | `exhausted` | 1 |
| `damage` | No archivada y `dañadas * 100 / recibidas >= damagePercent` | `high` | 2 |

- **Deuda:** la referencia es el `lastPaymentAt` **más antiguo** de las ventas con saldo. `N = piso((transcurrido - 24 h) / 5 h)`. Incluye ventas archivadas.
- **`damageEnabled`** activa a la vez `damage` y `bale`.
- **Orden:** prioridad y luego `id`. Con UUID basta comparar bytes.
- **Límites:** enteros; `stockLimit` 0–10000 (10), `deliveryHours` 1–720 (24), `damagePercent` 1–100 (10). Un valor inválido vuelve al predeterminado.
- **Lecturas:** una alerta está leída si se guardó con la misma `revision`. Al resolverse, la lectura se borra.
- **Números en los textos:** formato `es`, distinto de `formatCurrency`. Coma decimal y punto de miles solo desde cinco cifras: `C$1234,50`, `C$12.345,67`. El porcentaje lleva un decimal como máximo: 11,25 → `11,3`.
- **Textos:** usan el vocabulario del negocio en minúscula inicial. En singular solo cuando la cantidad es 1. `dateLabel` tiene el formato `6 sept 2026`.

## Precios

**Vigente en la base** (`bale_inventory_pricing`), y lo que debe devolver la API:

```
vendibles = max(recibidas - dañadas, 0)
costo     = inversión / vendibles                      (redondeado a 2 al salir)
base      = techo((inversión + ganancia) / vendibles / 5) * 5
```

| Nivel | Precio |
|---|---|
| `custom` | El personalizado, sin redondear |
| Cualquiera con precio fijo en la categoría | Ese precio |
| `economic` | `base` |
| `standard` | `techo(base * 1.20 / 5) * 5` |
| `premium` | `techo(base * 1.50 / 5) * 5` |

Sin piezas vendibles, `costo` y `base` son 0; `recommended_unit_price` puede ser nulo y la app lo trata como 0. **La API de lectura debe leer la vista, no recalcular.**

JS y esta fórmula se compararon en una muestra amplia (bases de 5 a 20 000 e inversiones de 1 000 a 12 000) y no hubo diferencias de redondeo.

`default_pricing_rules` permite cambiar factores, redondeo y topes, pero **la vista los ignora**: usa siempre 1.20, 1.50 y pasos de 5. `pricingPlan` tampoco interviene en el precio guardado. No aplicarlos en la Fase B.

`summarizePriceLines` suma cantidades y `cantidad * precio`. `priceMargin = (precio - costo) / precio * 100`, o 0 si el precio es 0.

## Avisos sobre el esquema

1. **Cuenta suspendida.** Con RLS, una cuenta inactiva no recibe error sino listas vacías. Comprobar `profiles.access_status` y responder `403 account_inactive` en todo menos `/v1/me`. Si no, el usuario verá su negocio "en cero".
2. **Totales coherentes.** `AsUser` usa `READ COMMITTED`, así que dos consultas pueden ver datos distintos. Para dashboard, alertas y vista previa del arqueo, usar `REPEATABLE READ` o una sola consulta.
3. **Alertas sin ajustes en la base.** Los límites y lecturas están en `localStorage`, y una copia por dispositivo en `push_subscriptions.settings`. En la Fase B, `GET /v1/alerts` los recibe como parámetros.
4. **`bale_inventory_pricing` no expone `owner_id`.** Con RLS funciona. Un proceso con `service_role`, como el futuro worker, debe unirla con `bales` para filtrar.
5. **Entregas pendientes.** `daily_summaries` y el dashboard difieren en un caso raro: una venta sin asignaciones cuenta en el dashboard y no en el cierre diario.
6. **Agotada por daños.** Una paca sin ventas y con todo dañado no genera la alerta `bale`, solo `damage`. Se conserva así.
