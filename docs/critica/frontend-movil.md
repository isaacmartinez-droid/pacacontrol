# Crítica del frontend y la experiencia móvil

Revisión del commit `130d50c`. Complementa [backend-go-postgres.md](backend-go-postgres.md).

**Conclusión.** La app no está rota visualmente en móvil: no hay desbordes horizontales y usa tarjetas en lugar de tablas. Lo que falla es el uso real en un teléfono. Se pierde lo escrito al cambiar de app, vender exige demasiados campos y recorrido, y sin señal no funciona. Varios arreglos son pequeños y no necesitan esperar al backend en Go.

## Cómo se comprobó

- **Medido**: copia desechable del proyecto, en Edge sin ventana, a 390×844, 360×640 y 320×568, con Supabase simulado y datos ficticios. Se recorrieron 17 pantallas.
- **Código**: deducido al leer el código, sin ejecutarlo.
- **Sin probar**: teléfonos físicos, Safari de iOS, lectores de pantalla, red móvil real y el portal `admin/` en ejecución.

## Lo que conviene conservar

- Ninguna de las 17 pantallas se desborda a lo ancho, ni siquiera a 320 px (medido).
- La barra inferior mide 74 px de alto y sus enlaces tienen al menos 56 px.
- Los campos tienen etiqueta visible y 48 px de alto. Hay `:focus-visible` y `prefers-reduced-motion`.
- El vocabulario configurable (`getBusinessTerms`) ya evita casi todo el texto "paca" en pantalla.
- En `admin/`, la única tabla se convierte en tarjetas por debajo de 768 px ([AdminAccountsPage.jsx:69](../../admin/src/pages/AdminAccountsPage.jsx#L69)).

## Hallazgos por severidad

### Críticos

**C1. Cambiar de app y volver borra la venta que se estaba escribiendo** (medido).
Con cantidad 7 y una paca elegida, al ocultar y mostrar la página el formulario volvió a cantidad 1 y sin paca. Pasa al abrir WhatsApp o la calculadora a mitad de una venta.
- Causa: al volver, supabase-js (2.115.0) emite otra sesión. [AuthContext.jsx:126-159](../../src/context/AuthContext.jsx#L126-L159) depende del objeto `session` completo y activa `isProfileLoading`. [ProtectedRoute.jsx:33](../../src/components/auth/ProtectedRoute.jsx#L33) sustituye entonces toda la app por "Verificando tu acceso…", desmonta la pantalla y obliga a descargar todo otra vez.
- Arreglo: depender de `session?.user?.id`, y no desmontar la app si ya hay un perfil válido de ese usuario. Además, guardar borradores locales de venta y compra.

**C2. Sin señal la app no abre, y volver a ella sin señal la bloquea** (código).
[sw.js](../../public/sw.js) solo atiende push: no tiene `fetch` ni caché, y solo se registra al activar o probar avisos ([devicePush.js:26,63](../../src/lib/devicePush.js#L26)). Si falla la consulta del perfil, [ProtectedRoute.jsx:41-50](../../src/components/auth/ProtectedRoute.jsx#L41-L50) muestra un error a pantalla completa y sin botón de reintento.
- Arreglo inmediato: botón "Reintentar" y conservar el último perfil válido ante un error de red.
- Con la API en Go: precargar la interfaz (Workbox o `vite-plugin-pwa`), catálogo en IndexedDB y cola de ventas con `Idempotency-Key`. La pantalla debe distinguir "guardada en el teléfono" de "sincronizada". Los datos locales se separan por negocio y usuario, y se borran al cerrar sesión, avisando antes si quedan ventas pendientes.

**C3. Registrar una venta simple es demasiado largo** (medido).
"Registrar pedido" queda a 2 264 px en un teléfono de 390×844 (la página mide 2,9 pantallas) y a 2 324 px en uno de 360×640 (3,9 pantallas). El total solo aparece abajo, junto al botón ([NewSalePage.jsx:233](../../src/pages/NewSalePage.jsx#L233)). No hay búsqueda de productos, botones +/− ni escaneo, y siempre hay que elegir la paca de origen a mano ([NewSalePage.jsx:213](../../src/pages/NewSalePage.jsx#L213)).
- Arreglo: ver "Flujo de venta propuesto". Como primer paso, barra fija inferior con total y botón de cobrar, y cliente y entrega plegados.

**C4. Cada acción vuelve a descargar toda la base** (medido).
Registrar una venta generó 15 peticiones: 1 de escritura y 14 de recarga. Coincide con el hallazgo 1 del informe de backend. En móvil es peor, porque el botón sigue en "Guardando…" hasta que termina la recarga: `registerSale` espera a `refresh()` ([PacaDataContext.jsx:370-371](../../src/context/PacaDataContext.jsx#L370-L371)).
- Arreglo inmediato: confirmar en cuanto el servidor acepta la venta y refrescar en segundo plano.
- Con la API en Go: TanStack Query con caché por recurso, invalidación selectiva y listas paginadas.

### Altos

**A1. "Registrar otro" deja el formulario bloqueado** (medido).
Tras una venta, la lista de origen solo contiene "Selecciona paca". El formulario nuevo nace con `categoryId: ''` ([NewSalePage.jsx:198](../../src/pages/NewSalePage.jsx#L198)), aunque el selector muestra la primera categoría. Con una sola categoría no hay forma de corregirlo desde el formulario; se recupera con la siguiente recarga de datos.
- Arreglo: iniciar la venta nueva con `categories[0]?.id`.

**A2. Reintentar una venta fallida duplica al cliente nuevo** (medido).
Dos intentos fallidos crearon dos clientes. El cliente se guarda antes que la venta y el formulario sigue en `'new'` ([NewSalePage.jsx:170-175](../../src/pages/NewSalePage.jsx#L170-L175)).
- Arreglo inmediato: guardar en el formulario el `id` del cliente ya creado. En Go: un solo `POST /v1/sales` transaccional que acepte un cliente nuevo.

**A3. Los campos usan letra de 14 px** (medido en todas las pantallas con campos).
Safari de iOS suele ampliar la página al enfocar un campo menor de 16 px, y luego hay que reducirla a mano. Origen: [index.css:99](../../src/index.css#L99).
- Arreglo: `font-size: 1rem` en `.sale-input`. No bloquear el zoom con `maximum-scale`.

**A4. Los avisos tapan la pantalla** (medido).
Tres avisos ocupan 366×506 px de 390×844, el 60 % del alto, durante 15 s y encima de los formularios ([AlertBanners.jsx:43-48](../../src/components/common/AlertBanners.jsx#L43-L48)).
- Arreglo: en móvil, un solo aviso compacto ("3 avisos · Ver") y ninguno en pantallas de captura. La campana ya los reúne.

**A5. Los botones ignoran sus estilos de texto** (medido).
Un botón con `text-xs font-bold` se dibuja a 16 px y peso 400. La regla `button { font: inherit }` ([index.css:52-54](../../src/index.css#L52-L54)) está fuera de capas y en Tailwind 4 gana a las utilidades. Por eso "Otro precio" se parte en dos líneas y las acciones principales se ven débiles. `.sale-input` tiene el mismo problema: con `pl-11` conserva 16 px de relleno, así que en el buscador de `admin/` el texto queda bajo el icono.
- Arreglo: mover las reglas base a `@layer base` y `.sale-input` a `@layer components`. Revisar después las pantallas, porque muchos botones pasarán a 12 px; conviene subirlos a 14 px.

**A6. Las pantallas nuevas se abren a medio recorrido** (medido).
Desde el inicio con scroll en 1 413 px, "Ver detalles" abrió la compra en 1 204 px. No hay restauración de scroll en el enrutador.
- Arreglo: al navegar hacia delante, subir al inicio y enfocar el `h1`; al volver atrás, restaurar la posición.

**A7. La inactividad cierra la sesión y apaga los avisos push** (código).
A los 30 minutos sin tocar la app abierta se ejecuta `disableDevicePush` y se cierra la sesión ([AuthContext.jsx:108-114](../../src/context/AuthContext.jsx#L108-L114)). El dueño deja de recibir justo los avisos pensados para cuando no mira la app. Si el sistema cierra la app, el temporizador desaparece, así que tampoco es una protección fiable.
- Arreglo: bloqueo con PIN o biometría, sesión revocable por dispositivo en Go y push independiente del bloqueo. Cerrar sesión a mano sí debe desactivar el push.

**A8. La navegación no prioriza vender** (código y capturas).
El botón central abre la lista de pedidos, no una venta nueva ([navigation.js:6](../../src/components/layout/navigation.js#L6)). Inventario y caja están escondidos en "Más". `/caja`, `/historial` y `/primeros-pasos` no marcan ninguna pestaña ([navigation.js:12](../../src/components/layout/navigation.js#L12)).
- Arreglo: Inicio · Inventario · **Vender** · Pedidos · Más, adaptado al rol (ver más abajo).

### Medios

- **M1. Zonas táctiles menores de 44 px** (medido). "Regresar" y la campana miden 40×40; "Ver artículos individuales", 16 px de alto; "Otros gastos de compra", 20 px. La papelera de categoría solo mide lo que su icono de 18 px ([NewBalePage.jsx:219](../../src/pages/NewBalePage.jsx#L219), código). Usar 44 px como mínimo y 48 px en acciones de venta.
- **M2. Compras, gastos y caja también son largos** (medido). Guardar una compra está a 2 258 px y guardar un arqueo a 1 519 px. En Gastos, el formulario empieza a 836 px y "Editar gasto" sube al inicio de la página, no al formulario ([ExpensesPage.jsx:105](../../src/pages/ExpensesPage.jsx#L105)). Dividir la compra en pasos (costos, productos, revisión) y abrir el gasto en una hoja inferior.
- **M3. Los errores no llevan al campo** (código). Se muestran junto al botón, sin enfocar ni marcar el campo ([NewSalePage.jsx:152-166](../../src/pages/NewSalePage.jsx#L152-L166)). Usar error por campo con `aria-invalid` y `aria-describedby`, y enfocar el primero.
- **M4. Teclado sin optimizar** (código). Casi ningún campo numérico define `inputMode`. Usar `decimal` para dinero y peso, `numeric` para unidades enteras, y `enterKeyHint`.
- **M5. Inicio saturado** (medido). 2 408 px con solo dos pedidos, dos párrafos de explicación antes de "Registrar venta" ([DashboardPage.jsx:147-148](../../src/pages/DashboardPage.jsx#L147-L148)) y todos los pedidos de la compra sin límite ([línea 190](../../src/pages/DashboardPage.jsx#L190)). Dejar ventas de hoy, por cobrar, stock bajo y cinco pedidos.
- **M6. Listas sin límite ni búsqueda** (código). Pedidos e Inventario no tienen buscador, y Clientes solo busca por nombre. Con cientos de registros se dibujan todos. Paginar y buscar en el servidor.
- **M7. Carga inicial pesada** (medido). Un solo archivo JS de 787 kB (215 kB comprimido), sin división por rutas ([App.jsx](../../src/App.jsx)). La fuente se importa desde Google en el CSS ([index.css:1](../../src/index.css#L1)) y el logotipo de acceso es un PNG de más de 300 kB. Usar `React.lazy`, fuente propia en WOFF2 y logotipo SVG o WebP. `public/brand/controlshop-app-icon-source.png` (1 MB) es un archivo fuente y no debería publicarse.
- **M8. Contraste insuficiente** (calculado). `text-slate-400` sobre blanco da cerca de 2,6:1 y `coral-600` sobre `coral-50` cerca de 3,7:1; WCAG AA pide 4,5:1 para texto normal. Además hay textos de 10 a 11 px en la barra inferior, estados y etiquetas. Usar `slate-600`, un coral más oscuro y 12 px como mínimo.

### Bajos

- **B1.** `index.html` no define `viewport-fit=cover`, así que los `env(safe-area-inset-*)` del CSS normalmente valen 0. Al activarlo, añadir también el margen superior de la cabecera.
- **B2.** El manifest comparte icono para `any` y `maskable`, y no tiene `shortcuts`. Separar iconos y añadir "Nueva venta". Incluir una invitación a instalar la app.
- **B3.** Archivar usa `window.confirm` ([BalesPage.jsx:27](../../src/pages/BalesPage.jsx#L27)). Cambiar por un diálogo propio o "Deshacer".
- **B4.** Los enlaces raíz (Pedidos, Clientes, Más) muestran "Regresar" al inicio, redundante con la barra inferior.
- **B5.** `Field`, `Money` y `Metric` están copiados en varias páginas. Crear componentes compartidos antes de rediseñar.

## Flujo de venta propuesto

Meta: venta de mostrador de un producto conocido en **4 toques o menos** y sin desplazarse.

1. **Vender** abre un buscador, el botón de escanear y los productos frecuentes.
2. Tocar un producto agrega una unidad. Una hoja inferior permite elegir variante, cantidad (+/−) o precio.
3. Una barra fija muestra "3 productos · C$450 · Cobrar".
4. Cobrar muestra efectivo exacto, monto recibido con cambio, y transferencia o tarjeta. Cliente, entrega y crédito son opcionales.
5. El comprobante se comparte por WhatsApp y "Nueva venta" queda lista.

El lote se asigna solo por FIFO, o por vencimiento más próximo en farmacia y perecederos. La elección manual queda como opción para negocios de pacas. El costo y la ganancia se ocultan al cajero.

Para el escaneo, `BarcodeDetector` no está disponible en todos los navegadores, en particular Safari de iOS. Hace falta un lector alternativo (por ejemplo ZXing en WASM, cargado solo al usarlo) y entrada manual. Los lectores Bluetooth funcionan como teclado.

## Navegación por rol

| Rol | Barra inferior |
|---|---|
| Dueño o administrador | Inicio · Inventario · **Vender** · Pedidos · Más |
| Cajero | Pedidos · Clientes · **Vender** · Caja · Más |
| Bodega | Inventario · Recibir · **Escanear** · Conteo · Más |

La sucursal activa debe verse en la cabecera. Al cambiarla con una venta abierta, hay que pedir confirmación. Ocultar opciones es solo comodidad: los permisos los aplica la API.

## Qué está acoplado a "pacas"

El texto ya es configurable, pero el modelo no. El asistente pregunta por variantes y modo de inventario, y esas respuestas no cambian las pantallas de venta ni de compra: solo se muestran en el asistente y en Ajustes. El propio asistente aclara que las variantes son para "siguientes mejoras" ([BusinessOnboardingPage.jsx:286](../../src/pages/BusinessOnboardingPage.jsx#L286)).

| Hoy | Dónde | Cambio |
|---|---|---|
| Se vende categoría + paca | [NewSalePage.jsx:19,213](../../src/pages/NewSalePage.jsx#L213), EditSalePage | Vender `variant_id`; lote opcional |
| Comprar es repartir un costo total entre categorías | [NewBalePage.jsx:53-71](../../src/pages/NewBalePage.jsx#L53-L71) | Líneas con producto, cantidad y costo; el reparto queda como modo "lote" |
| Solo cantidades enteras | [NewSalePage.jsx:158](../../src/pages/NewSalePage.jsx#L158) | Decimales según unidad: kg, metro, litro, caja |
| Precio por nivel y ganancia deseada por paca | [pricing.js](../../src/utils/pricing.js), BusinessPreferencesPage | Precio por variante, listas, mayoreo, descuentos e impuestos |
| Inicio, reportes y filtros giran en torno a una paca | DashboardPage, ReportsPage, [SalesPage.jsx:70-87](../../src/pages/SalesPage.jsx#L70-L87) | Giran en torno a fecha, sucursal y producto |
| Rutas `/pacas`, `?paca=` | [App.jsx:64-66](../../src/App.jsx#L64-L66), navigation.js, alerts.js | `/compras` y `/productos`, con redirección de las antiguas |
| Nombres `PacaDataContext`, `bales`, `baleInventory` | Todo `src/` | Renombrar al migrar cada pantalla, no de golpe |
| C$, `es-NI` y `America/Managua` fijos | [currency.js](../../src/utils/currency.js), [dates.js](../../src/utils/dates.js), dashboardFinancials.js y varias páginas | Moneda, idioma y zona horaria del negocio |
| Género fijo: "esta", "una", "Todas las" + término | DashboardPage, SalesPage, BalesPage | Frases neutras; hoy "Lote" produce "esta lote" |
| Un usuario es un negocio | AuthContext, `owner_id` en PacaDataContext | Negocio, sucursal y rol activos en la sesión |

Necesidades por giro:

| Giro | Imprescindible |
|---|---|
| Abarrotes | Código de barras, venta por peso, caja y unidad, vencimiento, venta muy rápida |
| Ferretería | Metro, kg y unidad, SKU, ubicación, cotizaciones, mayoreo |
| Ropa nueva | Matriz talla × color, cambios y devoluciones, fotos |
| Farmacia | Lote y vencimiento obligatorios, retiro de lotes, control de receta; validar antes la normativa local |
| Pacas | Reparto de costo, clasificación y recuperación de inversión (lo actual, como módulo) |

Orden sugerido: ropa y abarrotes primero. Farmacia al final, por sus requisitos legales.

## Dependencias directas de Supabase

Once archivos usan el cliente de Supabase. La API en Go debe cubrir estas operaciones; las rutas son una propuesta para acordar en OpenAPI.

| Archivo | Uso actual | Reemplazo |
|---|---|---|
| `src/lib/supabaseClient.js` | Crea el cliente | `src/lib/api.js`: `fetch`, renovación de sesión, errores con código, `Idempotency-Key` |
| `src/context/AuthContext.jsx` | `getSession`, `onAuthStateChange`, `signInWithPassword`, `signOut`, tabla `profiles`, RPC `accept_legal_terms` | `/v1/auth/*`, `GET /v1/me`, `POST /v1/me/legal-acceptance` |
| `src/context/PacaDataContext.jsx` (lectura) | 14 consultas | `/v1/dashboard`, `/products`, `/purchases`, `/sales`, `/customers`, `/expenses`, `/settings`, `/sync` |
| `src/context/PacaDataContext.jsx` (RPC) | `create_bale_with_expense_details`, `update_bale_with_expense_details`, `set_bale_archived`, `register_sale_with_items`, `update_sale_order`, `update_sale_payment`, `complete_sale_payment`, `update_sale_delivery_status`, `register_damaged_product`, `update_business_expense`, `update_business_profile`, `save_business_onboarding_draft`, `complete_business_onboarding`, `save_category_price_rules` | Escrituras por recurso |
| `src/context/PacaDataContext.jsx` (tablas) | Escribe en `expenses`, `monthly_expense_commitments`, `customers`, `business_settings`, `categories` | Endpoints con validación |
| `src/context/AlertsContext.jsx`, `src/lib/devicePush.js`, `src/components/common/DevicePushSettings.jsx` | Tabla `push_subscriptions` y sesión; además `/api/push-config` | `/v1/push/config`, `/v1/push/subscriptions` |
| `src/pages/CashReconciliationPage.jsx` | Tabla `cash_reconciliations`, RPC `save_cash_reconciliation` | `/v1/cash-sessions` |
| `src/pages/HistoryPage.jsx` | Tabla `business_history` | `GET /v1/audit-log` |
| `src/pages/ActivateAccountPage.jsx` | Edge Function `activate-account` | `/v1/invitations/{token}` y activación |
| `admin/src/AdminDataContext.jsx` | RPC `admin_list_accounts`, `admin_update_account` | `/v1/admin/accounts` |
| `admin/src/pages/AdminNewAccountPage.jsx` | RPC para listar, crear y revocar invitaciones | `/v1/admin/invitations` |

Tres detalles fáciles de pasar por alto:

- **Inicio de sesión.** El usuario se convierte en `usuario@<host de Supabase>` ([AuthContext.jsx:14-20](../../src/context/AuthContext.jsx#L14-L20)). Al migrar hay que extraer ese nombre y guardarlo como `username`. El esquema propuesto (`users.email`) necesita un campo `username`, o las cuentas actuales no podrán entrar con sus datos.
- **Cálculos en el navegador.** `dashboardFinancials.js`, `baleFinancials.js`, `cashReconciliation.js` y `alerts.js` necesitan todo el historial. Deben pasar al servidor **antes** de paginar; si no, los totales saldrán mal sin avisar. Sus pruebas actuales sirven como casos de referencia.
- **Pruebas de interfaz.** `tests/*-ui.smoke.mjs` simulan URLs de Supabase y habrá que adaptarlas a la nueva API.

## Orden de trabajo

1. **Ahora, sin esperar a Go:** C1, A1 a A6, M1, M4 y los arreglos inmediatos de C2 y C4.
2. **Con la API de lectura:** capa `api.js` y TanStack Query, pantalla por pantalla; división por rutas.
3. **Con productos y variantes:** nuevo flujo de venta, escaneo, navegación por rol y sucursal.
4. **Con idempotencia y `/sync`:** ventas sin conexión. No antes, por el riesgo de duplicarlas.

Conviene mantener React y la PWA: los problemas encontrados no exigen una app nativa. Reconsiderarlo solo si hacen falta impresoras Bluetooth en iPhone o escaneo continuo intensivo.

## Las 10 mejoras prioritarias para móvil

| # | Mejora | Hallazgo | Esfuerzo | Se da por hecha cuando |
|---|---|---|---|---|
| 1 | No perder lo escrito al cambiar de app | C1 | Bajo | Salir y volver conserva la venta |
| 2 | Corregir "Registrar otro" y el cliente duplicado | A1, A2 | Bajo | Dos ventas seguidas funcionan; reintentar crea un solo cliente |
| 3 | Campos de 16 px, teclado numérico y estilos de botón correctos | A3, A5, M4 | Bajo | Enfocar un campo en iPhone no amplía la página |
| 4 | Avisos compactos y scroll correcto al navegar | A4, A6 | Bajo | Ningún aviso tapa un formulario; cada pantalla abre arriba |
| 5 | Total y "Cobrar" siempre visibles | C3 | Bajo | Se ven a 360×640 sin desplazarse |
| 6 | Confirmar la venta sin esperar la recarga, y luego API paginada | C4 | Medio a alto | Tras guardar no se descarga el historial |
| 7 | Botón central "Vender" y barra según rol | A8 | Medio | Un toque abre la venta desde cualquier pantalla principal |
| 8 | Venta rápida con búsqueda, frecuentes y +/− | C3 | Alto | Venta simple en 4 toques o menos |
| 9 | Escaneo de código de barras | C3 | Medio | Funciona en Android y iPhone, con entrada manual |
| 10 | Abrir y vender sin conexión | C2 | Alto | Una venta en modo avión se sincroniza una sola vez |
