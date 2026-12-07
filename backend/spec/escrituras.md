# Escrituras de la API (Fase 2)

Propuesta, sin implementar. El contrato está en [openapi.yaml](../openapi/openapi.yaml), con `x-status: proposed`.

**Enfoque:** Go valida, llama a las funciones SQL actuales dentro de una transacción y responde con los datos actualizados. Las reglas de negocio no cambian en esta fase.

## Operaciones

| Ruta | Sustituye a | Responde |
|---|---|---|
| `POST /v1/sales` | `register_sale_with_items` e insert en `customers` | Venta + afectados |
| `PUT /v1/sales/{id}` | `update_sale_order` | Venta + afectados |
| `POST /v1/sales/{id}/payments` | `complete_sale_payment`, `update_sale_payment` | Venta + afectados |
| `PUT /v1/sales/{id}/delivery-status` | `update_sale_delivery_status` | Venta + afectados |
| `POST /v1/customers`, `PUT /v1/customers/{id}` | Escritura directa en `customers` | Cliente con totales |
| `POST /v1/purchases` | `create_bale_with_expense_details` | Compra + afectados |
| `PUT /v1/purchases/{id}` | `update_bale_with_expense_details` | Compra + afectados |
| `PUT /v1/purchases/{id}/archive` | `set_bale_archived` | Compra + afectados |
| `POST /v1/damaged-products` | `register_damaged_product` | Daño + afectados |
| `POST /v1/categories` | Escritura directa en `categories` | Categoría |
| `PUT /v1/categories/prices` | `save_category_price_rules` | Afectados |
| `POST /v1/expenses`, `PUT /v1/expenses/{id}` | Insert en `expenses`, `update_business_expense` | Gasto |
| `POST /v1/monthly-expenses`, `PUT /v1/monthly-expenses/{id}` | Escritura directa en `monthly_expense_commitments` | Meta |
| `POST /v1/cash-reconciliations` | `save_cash_reconciliation` | Arqueo |
| `PUT /v1/settings` | Upsert en `business_settings` | Preferencias y perfil |
| `PUT /v1/business-profile` | `update_business_profile` | Preferencias y perfil |
| `PUT /v1/onboarding/draft` | `save_business_onboarding_draft` | Preferencias y perfil |
| `POST /v1/onboarding/complete` | `complete_business_onboarding` | Preferencias, perfil y categorías |

Fuera de este encargo quedan `accept_legal_terms`, la lectura de `business_templates`, las suscripciones push y el portal administrativo. Harán falta antes de dejar Supabase.

## Idempotencia

Objetivo: que un reintento por mala señal nunca registre dos veces una venta.

**Cliente**
1. Crea un UUID por acción, no por intento, y lo guarda junto con el cuerpo ya serializado.
2. Reintenta con la **misma clave y los mismos bytes**.
3. Si el usuario cambia los datos, es otra acción y necesita otra clave. Antes debe saber si el intento anterior se guardó: si no hubo respuesta, primero lo repite tal cual.

**Servidor**

| Situación | Respuesta |
|---|---|
| `POST` sin clave o con formato inválido | `400 idempotency_key_required` |
| Clave nueva | Ejecuta y guarda la respuesta |
| Misma clave y misma petición, ya guardada | La misma respuesta, con `Idempotency-Replayed: true` |
| Misma clave con otro método, ruta o cuerpo | `409 idempotency_key_reused` |
| El primer intento sigue en curso | Espera hasta 5 s; después, `409 request_in_progress` con `Retry-After: 2` |
| El primer intento falló | No se guardó nada: se evalúa de nuevo |

- **Solo se guardan los éxitos.** Un rechazo no cambia datos, y repetirlo debe poder funcionar si, por ejemplo, ya se repuso el inventario.
- **Vigencia:** 30 días, para cubrir ventas en cola sin conexión. El cliente no reenvía de forma automática una acción de más de 29 días; pide revisarla.
- **Alcance:** la clave es única por cuenta.
- **En `PUT` es opcional.** Evita duplicar entradas del historial.
- La cuenta activa se comprueba siempre, también antes de repetir una respuesta guardada.
- Una respuesta repetida puede estar desactualizada. El cliente refresca esos registros después de recibirla.

**Tabla propuesta** (requiere una migración):

```sql
create table public.api_idempotency_keys (
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  key uuid not null,
  request_hash bytea not null,       -- sha256 de método, ruta y bytes del cuerpo
  response_status smallint,
  response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (owner_id, key)
);
create index api_idempotency_keys_created_idx on public.api_idempotency_keys (created_at);
alter table public.api_idempotency_keys enable row level security;
create policy "Own idempotency keys" on public.api_idempotency_keys for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.api_idempotency_keys from public, anon, authenticated;
grant select, insert, update on public.api_idempotency_keys to authenticated;
```

**Todo en una sola transacción** (`db.ReadWrite`, `READ COMMITTED`):

```
set local lock_timeout = '5s'
comprobar cuenta activa
insert into api_idempotency_keys (...) on conflict do nothing
  no insertó -> leer la fila y comparar la huella: repetir la respuesta o 409
  insertó    -> ejecutar la escritura, leer el resultado, guardar la respuesta
commit
```

El índice único hace esperar a un segundo intento simultáneo hasta que termina el primero. Como la clave y la venta se confirman juntas, no existe un estado intermedio. Guardar la clave en otra transacción rompería esa garantía.

`lock_timeout` también puede saltar por el inventario. En ese caso la respuesta es la misma y reintentar es seguro.

## Reglas de cada escritura

**Generales**
- El dinero llega como texto con dos decimales como máximo. Más decimales dan `422 invalid_amount`; la base los redondearía sin avisar.
- Dentro de los `jsonb` de las funciones SQL, cantidades y precios deben ser **números JSON**. Escribirlos desde el decimal exacto, sin pasar por `float64`.
- Campos desconocidos: `400 invalid_body`. Cuerpo máximo: 256 kB.
- Algunas funciones usan `not in (...)`, que deja pasar `null`. Go debe validar los campos obligatorios antes.

**Venta**
- Orden: crear `newCustomer`, si viene; `register_sale_with_items`; leer la venta y lo afectado. Si algo falla, tampoco queda el cliente. Esto corrige el hallazgo A2.
- `customerId` y `newCustomer` juntos: `422 customer_conflict`.
- `paidAmount` solo se admite con `partial`. Hoy la función lo ignora en los demás casos.
- La fecha de venta la pone el servidor. Para ventas sin conexión habrá que aceptar `soldAt`, pero la función registra el primer pago con la hora actual: hay que resolverlo en la Fase D, o el arqueo caerá en otro día.

**Cobro de saldo**
- `amount` es lo que vio el usuario. Se bloquea la venta (`for update`) y se compara con el saldo; si cambió, `409 balance_changed` con `details.balance`. Evita cobrar un monto distinto si otro dispositivo editó el pedido.
- Sigue sin haber abonos parciales posteriores, porque la base no los admite.

**Corrección de pedidos y compras**
- `PUT` sustituye todo. Si dos dispositivos editan a la vez, gana el último, igual que hoy. Con empleados (Fase C) convendrá agregar una versión y responder `409` si cambió.
- Archivar algo ya archivado no llama a la función SQL, porque cambiaría la fecha y agregaría historial.

**Preferencias**
- El upsert no debe tocar `default_target_margin`, que la app ya no usa.
- Reglas de precio inválidas: `422 invalid_pricing_rules`. No corregirlas en silencio.

## Qué devuelve `affected`

| Escritura | Categorías | Lotes | Compras | Clientes |
|---|---|---|---|---|
| Crear o corregir venta | Del pedido | Del pedido | Del pedido | El de la venta |
| Cobrar saldo | — | — | Del pedido | El de la venta |
| Estado de entrega | — | — | — | — |
| Crear, corregir o archivar compra | De la compra | Todos los suyos | La propia | — |
| Registrar daño | La del lote | Todos los de la compra | La del lote | — |
| Precios por categoría | Las enviadas | Los de esas categorías | — | — |

- Al corregir una venta se incluyen también los lotes, compras y clientes **anteriores**.
- Un daño cambia el costo unitario de toda la compra, por eso devuelve todos sus lotes.
- Dashboard, alertas, resumen de gastos, historial y cierres no se incluyen: el cliente los marca como vencidos y los pide al mostrarlos.

## Errores

`400` es una petición mal formada; `422`, datos que incumplen una regla; `409`, un estado actual que no lo permite.

**Cómo traducirlos en Go**
1. Validar antes en Go cuando se pueda, para indicar `field`.
2. Con un error de Postgres, buscar el mensaje en [errores-sql.json](errores-sql.json). `{}` representa un valor variable.
3. Si no está, usar la tabla por SQLSTATE y restricción.
4. Responder con un texto propio y neutral, nunca con el mensaje SQL: varios dicen "paca" o no llevan tildes.

Una prueba debe comparar los `raise exception` de la base con `errores-sql.json`, para que una migración nueva no agregue errores sin código.

**Códigos que agrega la API**

| Código | HTTP | Cuándo |
|---|---|---|
| `idempotency_key_required` | 400 | Falta la clave o no es un UUID |
| `invalid_body` | 400 | JSON inválido, campo desconocido o tipo incorrecto |
| `idempotency_key_reused` | 409 | La clave ya se usó con otra petición |
| `request_in_progress` | 409 | Otro intento o escritura sigue en curso |
| `balance_changed` | 409 | El saldo no coincide con `amount` |
| `customer_conflict` | 422 | Llegan `customerId` y `newCustomer` |
| `invalid_customer` | 422 | Nombre o teléfono inválidos |
| `invalid_monthly_expense` | 422 | Meta mensual inválida |
| `invalid_settings` | 422 | Preferencias inválidas |
| `invalid_pricing_rules` | 422 | Reglas de precio inválidas |
| `invalid_amount` | 422 | Monto con formato o tamaño inválido |
| `invalid_notes` | 422 | Notas de más de 1000 caracteres |
| `business_rule` | 422 | Regla SQL sin código asignado; registrar como advertencia |

**Por SQLSTATE y restricción**

| SQLSTATE | Restricción | Código | HTTP |
|---|---|---|---|
| 23505 | `categories_owner_id_name_key` | Releer la categoría y devolverla | 201 |
| 23514 | `customers_*` | `invalid_customer` | 422 |
| 23514 | `expenses_*` | `invalid_expense` | 422 |
| 23514 | `monthly_expense_commitments_*` | `invalid_monthly_expense` | 422 |
| 23514 | `damaged_products_*` | `invalid_damage` | 422 |
| 23514 | `bale_inventory_check` | `insufficient_stock` | 409 |
| 23514 | `bales_archived_reason_check` | `invalid_archive_state` | 422 |
| 23514 | `sales_notes_check`, `bales_notes_check`, `cash_reconciliations_notes_check` | `invalid_notes` | 422 |
| 23514 | `business_settings_*` | `invalid_settings` | 422 |
| 23514 | Cualquier otra | `business_rule` | 422 |
| 22003 | Número demasiado grande | `invalid_amount` | 422 |
| 42501 | Sin mensaje conocido | `forbidden` | 403 |
| 55P03 | `lock_timeout` | `request_in_progress` | 409 |
| 40P01, 40001 | Bloqueo mutuo o serialización | Reintentar la transacción una vez; luego `request_in_progress` | 409 |
| Otros | — | `internal` | 500 |

**`details` por código:** `insufficient_stock` lleva `available`; `quantity_below_committed`, `committed`; `total_below_paid`, `paidAmount`; `unknown_expense_methods`, `count`; `balance_changed`, `balance`.

### Todos los `raise exception` vigentes

Se obtuvieron aplicando las 34 migraciones en una base temporal y leyendo las funciones resultantes: 209 `raise exception`, 148 combinaciones de mensaje y SQLSTATE, y 66 códigos. Incluye funciones antiguas que la app ya no llama (`register_sale`, `register_sale_with_prices`, `update_bale_details`) y las administrativas.

<!-- tabla-errores -->
| Código | HTTP | SQLSTATE | Mensaje SQL | Funciones |
|---|---|---|---|---|
| `unauthorized` | 401 | P0001 | Debes iniciar sesión para registrar una merma. | `register_damaged_product` |
| `unauthorized` | 401 | P0001 | Debes iniciar sesion para registrar una venta. | `register_sale_with_items` |
| `unauthorized` | 401 | P0001 | Debes iniciar sesión para registrar una venta. | `register_sale`, `register_sale_with_prices` |
| `unauthorized` | 401 | P0001 | Debes iniciar sesion. | `accept_legal_terms`, `complete_sale_payment`, `set_bale_archived`, `update_sale_delivery_status` |
| `unauthorized` | 401 | 42501 | Debes iniciar sesión. | `enforce_business_write_access` |
| `unauthorized` | 401 | P0001 | Debes iniciar sesión. | `save_category_price_rules`, `update_bale_details`, `update_bale_details_with_profit`, `update_sale_order` |
| `account_inactive` | 403 | 42501 | Esta cuenta no tiene acceso activo. | `complete_business_onboarding`, `create_bale_with_expense_details`, `create_bale_with_inventory`, `enforce_business_write_access`, `save_business_onboarding_draft`, `update_bale_with_expense_details`, `update_business_profile` |
| `account_inactive` | 403 | P0001 | Esta cuenta no tiene acceso activo. | `complete_sale_payment`, `save_cash_reconciliation`, `set_bale_archived`, `update_business_expense`, `update_sale_order` |
| `admin_required` | 403 | 42501 | No tienes permisos de administrador. | `admin_create_account_invitation`, `admin_list_account_invitations`, `admin_revoke_account_invitation` |
| `admin_required` | 403 | P0001 | No tienes permisos de administrador. | `admin_list_accounts`, `admin_update_account` |
| `forbidden` | 403 | 42501 | El registro no pertenece a esta cuenta. | `enforce_business_record_links`, `enforce_business_write_access` |
| `forbidden` | 403 | 42501 | No se puede cambiar el propietario de un registro. | `enforce_business_write_access` |
| `account_not_found` | 404 | 23503 | La cuenta de acceso no existe. | `complete_account_invitation_activation` |
| `account_not_found` | 404 | P0001 | No encontramos esa cuenta. | `admin_update_account` |
| `expense_not_found` | 404 | P0001 | No se encontró el gasto o no te pertenece. | `update_business_expense` |
| `profile_not_found` | 404 | P0001 | No encontramos el perfil de esta cuenta. | `accept_legal_terms` |
| `profile_not_found` | 404 | P0001 | No se creó el perfil de la cuenta. | `complete_account_invitation_activation` |
| `purchase_not_found` | 404 | P0001 | No se encontró la compra. | `update_bale_with_expense_details` |
| `purchase_not_found` | 404 | P0001 | No se encontro la paca. | `set_bale_archived` |
| `purchase_not_found` | 404 | P0001 | No se encontró la paca. | `update_bale_details`, `update_bale_details_with_profit` |
| `sale_not_found` | 404 | P0001 | No se encontro el pedido. | `complete_sale_payment`, `update_sale_delivery_status` |
| `sale_not_found` | 404 | P0001 | No se encontró el pedido. | `update_sale_order` |
| `cannot_remove_own_admin` | 409 | P0001 | No puedes quitarte tu propio acceso administrador. | `admin_update_account` |
| `expense_breakdown_required` | 409 | P0001 | Los otros gastos de esta compra deben corregirse mediante su desglose. | `enforce_bale_other_expense_total` |
| `insufficient_stock` | 409 | P0001 | Inventario insuficiente: hay {} piezas disponibles. | `register_damaged_product` |
| `insufficient_stock` | 409 | P0001 | La paca elegida solo tiene {} piezas disponibles para este pedido. | `update_sale_order` |
| `insufficient_stock` | 409 | P0001 | La paca elegida solo tiene {} piezas disponibles. | `register_sale`, `register_sale_with_items`, `register_sale_with_prices` |
| `invitation_exists` | 409 | 23505 | Ya existe una invitación pendiente para ese usuario. | `admin_create_account_invitation` |
| `invitation_unavailable` | 409 | P0002 | La invitación ya no está disponible. | `complete_account_invitation_activation` |
| `onboarding_completed` | 409 | P0001 | La configuración inicial ya fue completada. | `save_business_onboarding_draft` |
| `onboarding_required` | 409 | P0001 | Completa primero la configuración inicial del negocio. | `update_business_profile` |
| `payment_required` | 409 | P0001 | Primero registra el pago completo antes de preparar o entregar el pedido. | `update_sale_delivery_status` |
| `purchase_archived` | 409 | P0001 | La paca esta archivada. Reactivala antes de modificar su inventario. | `ensure_active_bale_inventory` |
| `purchase_archived` | 409 | P0001 | Reactiva la compra antes de corregir sus otros gastos. | `validate_bale_other_expense_item` |
| `purchase_archived` | 409 | P0001 | Reactiva la paca antes de agregar inventario. | `protect_archived_bale_inventory` |
| `purchase_archived` | 409 | P0001 | Reactiva la paca antes de corregir su inventario. | `protect_archived_bale_inventory` |
| `purchase_archived` | 409 | P0001 | Reactiva la paca antes de corregir sus datos. | `protect_archived_bale_details` |
| `quantity_below_committed` | 409 | P0001 | Una categoría ya tiene {} piezas vendidas o dañadas y no puede quedar por debajo. | `update_bale_details`, `update_bale_details_with_profit` |
| `sale_already_paid` | 409 | P0001 | Este pedido ya esta pagado. | `complete_sale_payment` |
| `total_below_paid` | 409 | P0001 | El nuevo total es menor que lo ya pagado ({}). Ajusta los artículos o registra primero la devolución. | `update_sale_order` |
| `unknown_expense_methods` | 409 | P0001 | Revisa el medio de pago de {} gastos antes de guardar el arqueo. | `save_cash_reconciliation` |
| `username_taken` | 409 | 23505 | Ese usuario ya existe. | `admin_create_account_invitation` |
| `category_not_found` | 422 | P0001 | La categoría no existe o no te pertenece. | `register_sale`, `register_sale_with_prices` |
| `category_not_found` | 422 | P0001 | Una categoría no existe o no te pertenece. | `save_category_price_rules` |
| `customer_not_found` | 422 | P0001 | El cliente no existe o no te pertenece. | `register_sale`, `register_sale_with_items`, `register_sale_with_prices`, `update_sale_order` |
| `customer_required` | 422 | P0001 | Elige un cliente para conservar un saldo pendiente. | `update_sale_order` |
| `customer_required` | 422 | P0001 | Elige un cliente para realizar el envio. | `register_sale_with_items` |
| `customer_required` | 422 | P0001 | Elige un cliente para realizar el envío. | `update_sale_order` |
| `customer_required` | 422 | P0001 | Elige un cliente para registrar un pago pendiente o parcial. | `register_sale`, `register_sale_with_items`, `register_sale_with_prices` |
| `delivery_cost_required` | 422 | P0001 | Ingresa el costo real del delivery para este cliente. | `register_sale`, `register_sale_with_prices` |
| `delivery_cost_required` | 422 | P0001 | Ingresa el costo real del delivery. | `register_sale_with_items`, `update_sale_order` |
| `delivery_not_allowed` | 422 | P0001 | Un pedido que se recoge en tienda no lleva valores de delivery. | `register_sale_with_items`, `update_sale_order` |
| `delivery_not_allowed` | 422 | P0001 | Una venta de mostrador no lleva delivery. | `register_sale`, `register_sale_with_prices` |
| `duplicate_item` | 422 | P0001 | No repitas la misma categoria y paca; agrega sus precios dentro del mismo articulo. | `register_sale_with_items` |
| `duplicate_item` | 422 | P0001 | No repitas la misma categoría y paca; reúne sus precios en el mismo artículo. | `update_sale_order` |
| `invalid_account_update` | 422 | P0001 | Estado de acceso invalido. | `admin_update_account` |
| `invalid_account_update` | 422 | P0001 | Plan invalido. | `admin_update_account` |
| `invalid_account_update` | 422 | P0001 | Rol invalido. | `admin_update_account` |
| `invalid_account_update` | 422 | P0001 | Selecciona una cuenta. | `admin_update_account` |
| `invalid_activity_description` | 422 | P0001 | La descripción de la actividad no es válida. | `complete_business_onboarding`, `update_business_profile` |
| `invalid_archive_state` | 422 | P0001 | El estado de archivo es obligatorio. | `set_bale_archived` |
| `invalid_business_modes` | 422 | P0001 | Revisa cómo compras y vendes tus productos. | `complete_business_onboarding` |
| `invalid_business_name` | 422 | P0001 | Escribe un nombre de negocio válido. | `complete_business_onboarding`, `update_business_profile` |
| `invalid_cash_amount` | 422 | P0001 | Los montos del arqueo deben ser cero o mayores. | `save_cash_reconciliation` |
| `invalid_categories` | 422 | P0001 | Agrega las categorías de la paca. | `create_bale_with_inventory` |
| `invalid_categories` | 422 | P0001 | Confirma entre 1 y 30 categorías válidas. | `complete_business_onboarding` |
| `invalid_categories` | 422 | P0001 | La paca necesita al menos una categoría. | `update_bale_details`, `update_bale_details_with_profit` |
| `invalid_categories` | 422 | P0001 | La paca necesita entre 1 y 100 categorías. | `create_bale_with_inventory` |
| `invalid_categories` | 422 | P0001 | Revisa los nombres de categorías; no pueden repetirse. | `create_bale_with_inventory` |
| `invalid_category_prices` | 422 | P0001 | Las reglas de precio no son válidas. | `save_category_price_rules` |
| `invalid_category_prices` | 422 | P0001 | Los precios deben ser mayores que cero. | `save_category_price_rules` |
| `invalid_category_prices` | 422 | P0001 | Revisa los precios configurados. | `save_category_price_rules` |
| `invalid_custom_price` | 422 | P0001 | Revisa el precio personalizado de {}. | `create_bale_with_inventory` |
| `invalid_custom_price` | 422 | P0001 | Revisa el precio personalizado de la categoría. | `update_bale_details`, `update_bale_details_with_profit` |
| `invalid_damage` | 422 | P0001 | Revisa la cantidad y el motivo de daños de {}. | `create_bale_with_inventory` |
| `invalid_delivery_amount` | 422 | P0001 | El cobro de delivery no puede ser negativo. | `register_sale_with_items`, `update_sale_order` |
| `invalid_delivery_amount` | 422 | P0001 | Los valores de delivery no pueden ser negativos. | `register_sale`, `register_sale_with_prices` |
| `invalid_delivery_status` | 422 | P0001 | Estado de entrega invalido. | `update_sale_delivery_status` |
| `invalid_delivery_transition` | 422 | P0001 | Un pedido que se recoge en tienda no pasa a En camino. | `update_sale_delivery_status` |
| `invalid_expense` | 422 | P0001 | Revisa el concepto, monto, fecha y medio de pago del gasto. | `update_business_expense` |
| `invalid_first_payment` | 422 | P0001 | El primer pago debe ser mayor que cero y menor que el total. | `register_sale`, `register_sale_with_items`, `register_sale_with_prices` |
| `invalid_fulfillment_method` | 422 | P0001 | Forma de entrega invalida. | `register_sale_with_items` |
| `invalid_fulfillment_method` | 422 | P0001 | Forma de entrega inválida. | `update_sale_order` |
| `invalid_fulfillment_method` | 422 | P0001 | Selecciona una forma de entrega válida. | `complete_business_onboarding` |
| `invalid_invitation` | 422 | P0001 | El correo de contacto no es válido. | `admin_create_account_invitation` |
| `invalid_invitation` | 422 | P0001 | El plan seleccionado no es válido. | `admin_create_account_invitation` |
| `invalid_invitation` | 422 | P0001 | El teléfono de contacto no es válido. | `admin_create_account_invitation` |
| `invalid_invitation` | 422 | P0001 | El usuario debe usar el formato nombre.apellido, sin espacios ni tildes. | `admin_create_account_invitation` |
| `invalid_invitation` | 422 | P0001 | Escribe el nombre de la persona responsable. | `admin_create_account_invitation` |
| `invalid_invitation` | 422 | P0001 | La vigencia de la invitación o prueba no es válida. | `admin_create_account_invitation` |
| `invalid_legal_version` | 422 | P0001 | Las versiones legales no son válidas. | `admin_create_account_invitation` |
| `invalid_legal_version` | 422 | P0001 | Version legal invalida. | `accept_legal_terms` |
| `invalid_onboarding_draft` | 422 | P0001 | El avance de configuración no es válido. | `save_business_onboarding_draft` |
| `invalid_other_expenses` | 422 | P0001 | Cada otro gasto necesita concepto y monto. | `bale_other_expense_total` |
| `invalid_other_expenses` | 422 | P0001 | Cada otro gasto necesita un concepto y un monto mayor que cero. | `bale_other_expense_total` |
| `invalid_other_expenses` | 422 | P0001 | El total de otros gastos es demasiado grande. | `bale_other_expense_total` |
| `invalid_other_expenses` | 422 | P0001 | Los otros gastos deben enviarse como una lista. | `bale_other_expense_total` |
| `invalid_other_expenses` | 422 | P0001 | Revisa los montos de otros gastos. | `bale_other_expense_total` |
| `invalid_other_expenses` | 422 | P0001 | Una compra admite como máximo 50 conceptos de otros gastos. | `bale_other_expense_total` |
| `invalid_payment_method` | 422 | P0001 | Metodo de pago invalido. | `complete_sale_payment`, `register_sale_with_items` |
| `invalid_payment_method` | 422 | P0001 | Método de pago inválido. | `register_sale`, `register_sale_with_prices` |
| `invalid_payment_status` | 422 | P0001 | Estado de pago invalido. | `register_sale_with_items` |
| `invalid_payment_status` | 422 | P0001 | Estado de pago inválido. | `register_sale`, `register_sale_with_prices` |
| `invalid_period` | 422 | P0001 | Elige un período válido, sin fechas futuras. | `save_cash_reconciliation` |
| `invalid_price_level` | 422 | P0001 | Nivel de precio inválido. | `create_bale_with_inventory`, `update_bale_details`, `update_bale_details_with_profit` |
| `invalid_price_line` | 422 | P0001 | Cada cantidad debe ser mayor que cero. | `register_sale_with_prices` |
| `invalid_price_line` | 422 | P0001 | Cada cantidad y precio debe ser mayor que cero. | `register_sale_with_items`, `update_sale_order` |
| `invalid_price_line` | 422 | P0001 | Cada precio debe ser mayor que cero. | `register_sale_with_prices` |
| `invalid_price_line` | 422 | P0001 | Cada renglon necesita cantidad y precio numericos. | `register_sale_with_items` |
| `invalid_price_line` | 422 | P0001 | Cada renglón necesita cantidad y precio numéricos. | `register_sale_with_prices`, `update_sale_order` |
| `invalid_price_line` | 422 | P0001 | El precio por pieza debe ser mayor que cero. | `register_sale` |
| `invalid_price_line` | 422 | P0001 | Revisa las cantidades y precios de la venta. | `register_sale_with_items`, `register_sale_with_prices` |
| `invalid_price_line` | 422 | P0001 | Revisa las cantidades y precios del pedido. | `update_sale_order` |
| `invalid_purchase_costs` | 422 | P0001 | El margen debe estar entre 1% y 90%. | `update_bale_details` |
| `invalid_purchase_costs` | 422 | P0001 | La ganancia deseada no puede ser negativa. | `update_bale_details_with_profit` |
| `invalid_purchase_costs` | 422 | P0001 | Los costos no pueden ser negativos. | `update_bale_details`, `update_bale_details_with_profit` |
| `invalid_purchase_costs` | 422 | P0001 | Revisa la fecha y el costo de compra. | `update_bale_details`, `update_bale_details_with_profit` |
| `invalid_purchase_costs` | 422 | P0001 | Revisa la fecha, costos y ganancia deseada de la paca. | `create_bale_with_inventory` |
| `invalid_quantity` | 422 | P0001 | La cantidad debe ser mayor que cero. | `register_damaged_product`, `register_sale` |
| `invalid_quantity` | 422 | P0001 | Las cantidades deben ser números enteros; revisa los daños. | `create_bale_with_inventory` |
| `invalid_quantity` | 422 | P0001 | Revisa las cantidades de la paca. | `update_bale_details`, `update_bale_details_with_profit` |
| `invalid_vocabulary` | 422 | P0001 | El vocabulario del negocio está incompleto. | `validate_business_vocabulary` |
| `invalid_vocabulary` | 422 | P0001 | El vocabulario del negocio no es válido. | `validate_business_vocabulary` |
| `invalid_vocabulary` | 422 | P0001 | Revisa las palabras personalizadas del negocio. | `validate_business_vocabulary` |
| `inventory_mismatch` | 422 | 23514 | La categoría no corresponde al inventario. | `enforce_business_record_links` |
| `inventory_mismatch` | 422 | P0001 | La paca elegida no corresponde a esta categoría o no te pertenece. | `register_sale`, `register_sale_with_prices` |
| `inventory_mismatch` | 422 | P0001 | Una categoría no pertenece a esta paca. | `update_bale_details`, `update_bale_details_with_profit` |
| `inventory_mismatch` | 422 | P0001 | Una paca no corresponde con la categoria seleccionada. | `register_sale_with_items` |
| `inventory_mismatch` | 422 | P0001 | Una paca no corresponde con la categoría seleccionada. | `update_sale_order` |
| `inventory_not_found` | 422 | P0001 | El inventario no existe o no te pertenece. | `register_damaged_product` |
| `inventory_not_found` | 422 | P0001 | Una paca elegida no existe o no te pertenece. | `register_sale_with_items`, `update_sale_order` |
| `inventory_required` | 422 | P0001 | Elige la paca exacta de donde salieron las prendas. | `register_sale`, `register_sale_with_prices` |
| `inventory_required` | 422 | P0001 | Revisa la categoria y la paca de cada articulo. | `register_sale_with_items` |
| `inventory_required` | 422 | P0001 | Revisa la categoría y la paca de cada artículo. | `update_sale_order` |
| `items_required` | 422 | P0001 | Agrega al menos un articulo a la venta. | `register_sale_with_items` |
| `items_required` | 422 | P0001 | Agrega al menos un precio a la venta. | `register_sale_with_prices` |
| `items_required` | 422 | P0001 | Cada articulo necesita al menos una cantidad y precio. | `register_sale_with_items` |
| `items_required` | 422 | P0001 | Cada artículo necesita al menos una cantidad y precio. | `update_sale_order` |
| `items_required` | 422 | P0001 | El pedido necesita al menos un artículo. | `update_sale_order` |
| `partial_payment_not_supported` | 422 | P0001 | Los pagos parciales solo se registran como primer pago al crear la venta. | `update_sale_payment` |
| `price_order_invalid` | 422 | P0001 | El precio económico no puede superar al precio normal. | `save_category_price_rules` |
| `price_order_invalid` | 422 | P0001 | El precio económico no puede superar al precio premium. | `save_category_price_rules` |
| `price_order_invalid` | 422 | P0001 | El precio normal no puede superar al precio premium. | `save_category_price_rules` |
| `purchase_lines_mismatch` | 422 | P0001 | Deben conservarse todas las categorías de la paca. | `update_bale_details`, `update_bale_details_with_profit` |
| `related_record_not_found` | 422 | 23514 | El gasto y la compra deben pertenecer al mismo negocio. | `validate_bale_other_expense_item` |
| `related_record_not_found` | 422 | P0001 | La paca del gasto no pertenece a esta cuenta. | `validate_expense_bale_owner` |
| `related_record_not_found` | 422 | 23514 | Los registros relacionados deben pertenecer al mismo negocio. | `enforce_business_record_links` |
| `template_unavailable` | 422 | P0001 | La plantilla seleccionada no está disponible. | `complete_business_onboarding` |
<!-- fin-tabla-errores -->
