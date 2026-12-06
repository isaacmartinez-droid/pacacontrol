# Sincronización automática y uso sin conexión

Fecha: 6 de diciembre de 2026. Estado: **propuesta de diseño, sin implementar.**

## Objetivo

Que una persona pueda seguir vendiendo y anotando gastos cuando el teléfono se
queda sin señal, y que la app suba esos registros sola cuando vuelva la
conexión, sin duplicarlos ni descuadrar inventario, caja o saldos.

No es objetivo (por ahora): trabajar días enteros sin internet, editar o borrar
registros sin conexión, ni crear compras/pacas sin conexión.

## Punto de partida (cómo funciona hoy)

- Todo se lee y escribe en Supabase en el momento. Sin red, la app muestra
  "No pudimos conectar con el servidor" y no guarda nada.
- `public/sw.js` solo atiende notificaciones push: no guarda pantallas ni datos.
- Las escrituras importantes pasan por funciones de la base que validan todo de
  una vez: `register_sale_with_items` (ya acepta `p_sold_at`, la fecha real de la
  venta), `register_damaged_product`, `update_sale_payment`, etc. Los gastos se
  insertan directo en `expenses`.
- Ninguna escritura tiene hoy un identificador de solicitud: si el teléfono
  reenvía la misma venta, se registraría dos veces.
- Los textos de la app no prometen uso sin internet, y no deben hacerlo hasta
  terminar la fase 2.

## El problema de fondo: los conflictos

Guardar en el teléfono es fácil. Lo difícil es lo que pasa al sincronizar:

| Caso | Ejemplo | Riesgo |
|---|---|---|
| Doble envío | Se cae la señal justo después de enviar y la app reintenta | Venta duplicada |
| Inventario agotado | Dos teléfonos venden sin red la última pieza | Una venta sobra |
| Datos viejos | El precio o el cliente cambió mientras el teléfono estaba sin red | Venta con datos desactualizados |
| Cuenta suspendida | La cuenta se suspende mientras el teléfono guardaba ventas | Escrituras rechazadas |
| Varios dispositivos | El dueño revisa caja en la computadora mientras el teléfono no sincronizó | Cifras distintas por un rato |

Regla que no cambia: **el servidor sigue siendo quien decide.** El teléfono
propone; la base valida inventario, permisos y estado de la cuenta como hoy.

## Opciones

1. **Cola de envíos pendientes (recomendada).** El teléfono guarda en IndexedDB
   cada operación que no pudo enviar y la reenvía al volver la red, usando las
   mismas funciones de la base. Esfuerzo medio; sin servicios nuevos.
2. **Motor de sincronización** (PowerSync o ElectricSQL sobre Supabase). Copia
   parcial de la base dentro del teléfono y sincronización en ambos sentidos.
   Más potente, pero suma costo mensual, otra dependencia y obliga a rehacer
   cómo se escriben los datos. Tiene sentido solo si la fase 2 demuestra que
   hace falta más.
3. **App "primero sin conexión" completa.** Reescritura grande. No justificada hoy.

## Diseño recomendado (opción 1)

### Qué se guarda en el teléfono

- **Lectura:** la última copia de los datos que la app ya carga (resumen de
  inventario, pacas, clientes, ventas recientes, gastos del mes), con la fecha y
  hora en que se cargó.
- **Pantallas:** el service worker guarda los archivos de la app para que abra
  sin red.
- **Cola:** las operaciones pendientes, cada una con un `request_id` (UUID creado
  en el teléfono), el usuario dueño, la hora real y los datos a enviar.
- Nada de contraseñas ni tokens extra: se usa la sesión que Supabase ya guarda.
  Al cerrar sesión se borran la copia y la cola; si la cola tiene pendientes, se
  avisa antes.

### Qué operaciones entran en la cola

| Fase | Operación | Por qué |
|---|---|---|
| 2 | Venta nueva | Es lo que más se pierde sin señal |
| 2 | Gasto nuevo | Simple y frecuente |
| 2 | Abono o pago de un pedido | Frecuente, afecta caja |
| 3 | Producto dañado, cliente nuevo | Menos urgentes |
| — | Editar, borrar, archivar, compras nuevas, arqueo | Siguen requiriendo conexión |

### Cambios en la base

- Tabla `client_requests (owner_id, request_id, operation, result, created_at)`
  con llave única `(owner_id, request_id)`.
- Las funciones de la fase 2 reciben `p_request_id`. Si ese id ya se procesó,
  devuelven el resultado guardado en vez de registrar otra vez. Así reintentar
  es siempre seguro.
- Los gastos pasan a una función (`register_expense`) para poder aplicar lo mismo.
- Se conserva `p_sold_at` con la hora real del teléfono, validando que no sea
  futura ni de más de 7 días atrás.

### Qué pasa al sincronizar

1. Al volver la red (evento `online`, al abrir la app, o cada 30 s mientras haya
   pendientes) se envía la cola en orden, de una operación a la vez.
2. Respuesta correcta → se quita de la cola y se actualiza la copia local.
3. Error de red → se queda en la cola y se reintenta más tarde.
4. Rechazo de la base (por ejemplo, inventario insuficiente o cuenta suspendida)
   → la operación pasa a **"Necesita revisión"**: no se pierde y no se reintenta
   sola. La persona ve qué pasó y decide (ajustar cantidad, cancelar).

### Qué ve la persona

- Una franja discreta arriba: "Sin conexión · 3 registros por subir" y luego
  "Todo sincronizado".
- Las ventas pendientes aparecen en la lista con la etiqueta **"Por subir"**
  (con palabra, no solo color).
- Al vender sin red, la app avisa: "Se guardó en este teléfono y se subirá
  cuando vuelva la señal. El inventario se confirma al subir."
- Una pantalla "Pendientes" en Más, con lo que falta subir y lo que necesita
  revisión.
- Las cifras de Inicio, Caja y Reportes llevan "Actualizado a las 3:40 p. m."
  cuando vienen de la copia local.

## Fases

| Fase | Contenido | Cómo saber que quedó bien |
|---|---|---|
| 1. Abrir sin red | Service worker guarda la app; copia local de lectura; franja de estado | Con el teléfono en modo avión la app abre y muestra los últimos datos con su hora |
| 2. Cola de ventas, gastos y abonos | `request_id`, `client_requests`, cola en IndexedDB, "Por subir" y "Necesita revisión" | Vender 5 veces en modo avión, reconectar: 5 ventas, ni una más; inventario y caja cuadran |
| 3. Ampliar | Daños y clientes nuevos; pruebas con varios dispositivos | Dos teléfonos sin red venden la última pieza: una entra, la otra queda en revisión con mensaje claro |

Sugerencia: hacer la fase 1, probarla con 2 o 3 negocios reales y medir cuántas
veces se quedan sin red antes de invertir en la fase 2.

## Pruebas necesarias

- Base de datos (PGlite): mismo `request_id` dos veces → un solo registro;
  inventario insuficiente → rechazo con mensaje en español; cuenta suspendida →
  rechazo.
- Interfaz (Playwright con red cortada): vender sin red, reconectar, verificar
  que la cola se vacía y las cifras cuadran; cerrar sesión con pendientes avisa.
- Teléfono real: Android con Chrome en modo avión y con señal intermitente; iPhone
  con Safari, que limita el trabajo en segundo plano (la cola se envía al abrir la
  app, no con la app cerrada).

## Decisiones pendientes del dueño

1. ¿Cuánto tiempo puede quedar algo sin subir antes de alertar? (Propuesta: 24 h.)
2. ¿Se permite vender sin red una pieza que el teléfono cree que queda, sabiendo
   que puede ir a revisión? (Propuesta: sí, avisando.)
3. ¿Abonos sin conexión en la fase 2 o se dejan para la 3?
4. ¿Cuándo se podrá decir "funciona sin internet" en los textos y en la venta del
   producto? (Propuesta: solo al terminar la fase 2 y probarla en teléfonos reales.)
