# Fase C: producto y experiencia móvil

Propuesta para revisar. No cambia la app ni la base de datos. La parte de datos está en [datos.md](datos.md).

## En resumen

Hoy la app vende "categoría + paca". La Fase C la convierte en una app que vende **productos**, y las pacas pasan a ser una forma de comprar.

- **Vender en 4 toques o menos**, con búsqueda, productos frecuentes y escaneo.
- **Un solo sistema para varios giros.** Cada negocio activa solo lo que necesita.
- **Empleados con rol** (dueño, cajero, bodega) y una o más sucursales.
- **Quien trabaja con pacas no pierde nada**: ni datos, ni cálculos, ni su forma de trabajar.

Antes de construir hacen falta tus respuestas a las [preguntas del final](#decisiones-que-necesitamos). Cada una trae una recomendación.

## Giros y prioridad

| Orden | Giro | Imprescindible para empezar | Puede esperar |
|---|---|---|---|
| 1 | **Ropa y calzado** | Talla y color, precio por producto, cambios, crédito a clientes | Fotos, etiquetas |
| 1 | **Abarrotes** | Código de barras, venta por peso, caja y unidad, venta muy rápida, stock mínimo | Balanza conectada, vencimientos |
| 2 | **Ferretería** | Metro, kilo y unidad, código propio, precio por mayor, ubicación en estante | Cotizaciones |
| 3 | **Farmacia** | Lote y vencimiento obligatorios, retiro de lotes | Control de recetas |

Farmacia va al final porque sus reglas sanitarias hay que confirmarlas con una persona experta en la normativa local antes de diseñarla.

**Cómo se adapta.** El asistente inicial ya pregunta el tipo de negocio. Con eso activa estas funciones, que luego se pueden cambiar en Ajustes:

| Función | Ropa | Abarrotes | Ferretería | Farmacia | Pacas |
|---|---|---|---|---|---|
| Variantes (talla, color) | Sí | — | Opcional | — | — |
| Código de barras | Opcional | Sí | Sí | Sí | — |
| Cantidades con decimales | — | Sí | Sí | — | — |
| Caja y unidad | — | Sí | Sí | Sí | — |
| Vencimientos | — | Opcional | — | Obligatorio | — |
| Precio por mayor | Opcional | Opcional | Sí | — | Opcional |
| Reparto de costo por paca | Opcional | — | — | — | Sí |

Una función apagada no aparece en ninguna pantalla.

## Venta rápida

**Meta:** una venta de mostrador de un producto frecuente, pagada en efectivo exacto, en **4 toques desde Inicio**: Vender → producto → Cobrar → Efectivo exacto.

```
+----------------------------------+
| <  Vender          Centro  [...] |
+----------------------------------+
| [ Buscar producto...    ] [SCAN] |
|                                  |
| Frecuentes                       |
| +-------------+ +-------------+  |
| | Arroz 1 lb  | | Aceite 1 L  |  |
| | C$18        | | C$75        |  |
| +-------------+ +-------------+  |
| +-------------+ +-------------+  |
| | Jabón       | | Queso       |  |
| | C$25        | | C$90 / lb   |  |
| +-------------+ +-------------+  |
|                                  |
| En esta venta                    |
| Arroz 1 lb        [-]  2  [+]    |
| Queso             0.75 lb   C$68 |
+----------------------------------+
| 2 productos  C$104   [ COBRAR ]  |
+----------------------------------+
```

- Tocar un producto agrega uno. Tocarlo de nuevo suma otro.
- Si tiene tallas o se vende por peso, se abre una hoja para elegir.
- "Frecuentes" son los más vendidos de esa sucursal en los últimos 30 días. El dueño puede fijar los suyos.
- La búsqueda acepta nombre, código propio o código de barras, sin importar tildes.
- El lote se elige solo: primero el más antiguo, o el que vence antes. En modo pacas se puede elegir a mano.

**Producto con variantes**

```
+----------------------------------+
| Camisa polo                 C$350|
| Color                            |
| [ Azul ]  ( Negro )  ( Blanco )  |
| Talla                            |
| ( S )   [ M ]   ( L )   ( XL )   |
|   2       5      1     agotada   |
|                                  |
| Cantidad          [-]   1   [+]  |
| [       AGREGAR  -  C$350      ] |
+----------------------------------+
```

**Cobrar**

```
+----------------------------------+
| <  Cobrar                   C$104|
+----------------------------------+
| [      EFECTIVO EXACTO         ] |
| Recibido:  (C$120) (C$200) (___) |
| Cambio: C$16                     |
|                                  |
| ( Transferencia )  ( Tarjeta )   |
|                                  |
| + Cliente   + Envío   + Crédito  |
+----------------------------------+
```

Al terminar: compartir comprobante por WhatsApp, imprimir (si se usa) y "Nueva venta". Cliente, envío y crédito no estorban a quien no los necesita.

**Escaneo**

1. La cámara usa el lector del navegador (`BarcodeDetector`) cuando existe, como en Chrome para Android.
2. Donde no existe, como en Safari de iPhone, se descarga un lector propio (ZXing) la primera vez.
3. Siempre se puede escribir el código.
4. Los lectores Bluetooth y USB funcionan como teclado, sin configuración especial.

Tras cada lectura, el teléfono suena o vibra si puede, y la cámara sigue abierta para el siguiente producto. Si el código no existe, quien tenga permiso puede crear el producto ahí mismo.

**Errores frecuentes que debe resolver**
- Sin existencias: avisa y deja al dueño elegir si se puede vender igual (ver decisión 6).
- Quitar un producto por error: "Deshacer".
- Dejar una venta en espera para atender a otra persona.

## Roles y sucursales

| Puede | Dueño | Cajero | Bodega |
|---|---|---|---|
| Vender y cobrar | Sí | Sí | — |
| Ver costos y ganancias | Sí | — | — |
| Cambiar precio o dar descuento | Sí | Hasta un límite | — |
| Anular o devolver | Sí | Con autorización | — |
| Abrir y cerrar su caja | Sí | Sí | — |
| Recibir compras | Sí | — | Sí, sin ver costos |
| Contar y transferir inventario | Sí | — | Sí |
| Reportes, ajustes y empleados | Sí | — | — |

También habrá un rol de administrador: como el dueño, pero sin gestionar empleados, sucursales ni el plan.

El servidor debe aplicar estos permisos y **no enviar** costos a quien no puede verlos. Ocultarlos en pantalla no basta.

**Menú inferior según el rol**

```
Dueño    Inicio    Inventario  [VENDER]   Pedidos    Más
Cajero   Pedidos   Clientes    [VENDER]   Caja       Más
Bodega   Inventario Recibir    [ESCANEAR] Contar     Más
```

**Sucursal activa**
- Con una sola sucursal no se muestra nada.
- Con varias, aparece en la cabecera y se cambia con un toque. La app recuerda la última en cada teléfono.
- Con productos en la venta, cambiar de sucursal pide confirmación.
- Cada persona ve solo sus sucursales. El dueño puede ver todas juntas en Inicio y Reportes, pero para vender o recibir elige una.

**Teléfono compartido.** Cada empleado entra con su PIN, sin cerrar la sesión del negocio. Así cada venta queda a nombre de quien la hizo.

## Cómo cambian las pantallas

| Pantalla | Hoy | Fase C |
|---|---|---|
| Inicio | Gira en torno a una paca | Ventas de hoy, por cobrar, stock bajo y caja. La paca activa, solo si usas pacas |
| Vender | Formulario largo | Venta rápida |
| Compras | Costo total repartido entre categorías | Productos con cantidad y costo. El reparto sigue disponible |
| Inventario | Piezas por categoría | Productos con existencias por sucursal, filtros y stock mínimo |
| Pedidos | Filtro por paca | Filtro por fecha, estado, persona y sucursal |
| Daños | Registro aparte | Un tipo de ajuste de inventario, con motivo |
| Caja | Arqueo por fechas | Turno con apertura y cierre por persona |
| Reportes | Última paca | Por fecha, producto, sucursal y persona |
| Clientes y gastos | — | Casi iguales. El gasto puede asignarse a una sucursal |

### Crear un producto

Obligatorio: nombre, unidad y precio. Lo demás es opcional y aparece según las funciones activas.

En ropa, se marcan tallas y colores y la app crea las combinaciones. El precio es común y se ajusta solo donde cambie. También se podrá importar un Excel: muestra una vista previa y los errores antes de guardar.

### Recibir una compra

```
+----------------------------------+
| <  Recibir compra         Centro |
+----------------------------------+
| Proveedor   [ Distribuidora X  ] |
| [ Buscar o escanear...  ] [SCAN] |
|                                  |
| Arroz 1 lb                       |
| 2 cajas x 24 = 48      C$720     |
| C$15 c/u          Vence 03/2027  |
|                                  |
| Aceite 1 L                       |
| 12 unidades            C$744     |
| C$62 c/u                         |
+----------------------------------+
| Transporte C$60    Total C$1,524 |
| [       GUARDAR COMPRA         ] |
+----------------------------------+
```

- El transporte y otros gastos se reparten entre los productos según su costo.
- Si el costo sube, la app lo avisa y sugiere revisar el precio de venta. No lo cambia sola.
- Bodega registra lo que llegó; el dueño completa los costos después.

### Unidades, peso y presentaciones

- Cada producto tiene una unidad base: unidad, libra, kilo, metro o litro.
- Las cantidades admiten hasta tres decimales, solo en unidades que lo permiten.
- En productos por peso se escribe la cantidad o el monto: "C$50 de queso" calcula el peso.
- Una presentación convierte a la base: 1 caja = 24 unidades. Puede tener su propio precio y código de barras.

### Lotes y vencimientos

- Al recibir se anota la fecha de vencimiento y, si hace falta, el número de lote.
- Aviso de "por vencer" a 30 días, ajustable.
- Al vender sale primero lo que vence antes. Lo vencido no se puede vender; se registra como merma.

### Conteo físico

```
+----------------------------------+
| <  Conteo: Bebidas        Centro |
| [ Escanear o buscar...  ] [SCAN] |
| Contados 12 de 40                |
|                                  |
| Agua 600 ml       [-]  23  [+]   |
| Refresco 1.5 L    [-]  10  [+]   |
+----------------------------------+
| [  PAUSAR  ]     [   REVISAR   ] |
+----------------------------------+
```

- Se puede contar todo, una categoría o un estante, y pausar.
- Mientras se cuenta no se muestra la cantidad esperada, para no influir.
- Al revisar aparecen las diferencias y su valor. El dueño las aprueba.
- Se puede seguir vendiendo: las ventas hechas durante el conteo se descuentan.

### Transferir entre sucursales

La sucursal de origen envía y la mercancía queda "en camino". La de destino confirma lo que llegó. Si falta algo, queda una diferencia por resolver y no desaparece.

## Las pacas como módulo

| Se conserva | Cómo |
|---|---|
| Códigos `PAC-0001` e historial | Sin cambios |
| Reparto del costo entre piezas | Modo "Por paca" al registrar una compra |
| Niveles económico, normal y premium | Precios sugeridos del módulo |
| Inversión recuperada y meta de ganancia | Vista de cada paca |
| Elegir de qué paca sale la pieza | Visible al vender |
| Archivar pacas | Sin cambios |

- Cada categoría actual se convierte en un producto genérico: "Pantalones" se sigue vendiendo como "Pantalones".
- Las cuentas actuales quedan con el módulo encendido y las funciones nuevas apagadas. **Al actualizar, sus totales deben ser iguales a los de antes.**
- Un negocio puede mezclar: pacas de ropa usada y, además, productos nuevos con talla y código.

## Sin conexión

El diseño se prepara ahora y se construye en la Fase D. Catálogo y precios se guardan en el teléfono, y las ventas esperan en una cola visible: "2 ventas por enviar".

Dos reglas afectan desde ya a los datos:
1. La venta y su pago deben conservar **la hora en que ocurrieron**, no la de envío. Hoy el pago toma la hora de envío y caería en la caja de otro día.
2. Dos teléfonos sin señal pueden vender la última pieza. La venta no se rechaza, porque ya ocurrió: queda una existencia negativa con un aviso para corregirla.

## Entregas

Cada entrega se puede usar y probar por sí sola. La última columna indica el paso técnico de [datos.md](datos.md) que necesita.

| Entrega | Contenido | Termina cuando | Datos |
|---|---|---|---|
| E1 | Productos, precios y migración de pacas | Una cuenta actual ve los mismos totales | C1 y C3 |
| E2 | Venta rápida, frecuentes y código de barras | Venta simple en 4 toques o menos, en Android y iPhone | C3 |
| E3 | Variantes, decimales, presentaciones y compras con líneas | Una tienda de ropa y una pulpería operan una semana completa | C3 |
| E4 | Empleados, roles, PIN y turnos de caja | Un cajero no recibe costos ni por la API | C2 y C4 |
| E5 | Sucursales, transferencias y conteo | Lo enviado es igual a lo recibido más las diferencias | C3 |
| E6 | Lotes y vencimientos | Lo vencido no se puede vender | C3 |

Recomendamos hacer el catálogo (C3) antes que los empleados (C2): la venta rápida beneficia a todos los negocios desde el primer día, y C2 no depende de ella. Si tus primeros clientes ya tienen empleados, se invierte el orden.

**Cómo sabremos que funciona**, midiendo con 2 o 3 negocios reales:
- Una persona nueva registra su primera venta en menos de 5 minutos, sin ayuda.
- Una venta de 3 productos escaneados toma menos de 20 segundos.
- El total del inventario y su libro de movimientos coinciden siempre.

## Fuera de la Fase C

Factura electrónica, contabilidad, balanzas conectadas, tienda en línea, pagos con terminal integrada, recetas médicas, restaurantes y servicios.

## Decisiones que necesitamos

**Antes de empezar**

| # | Pregunta | Recomendación si no hay preferencia | Afecta |
|---|---|---|---|
| 1 | ¿Qué negocios reales harán la prueba? | Una tienda de ropa, una pulpería y una cuenta actual de pacas | Todo |
| 2 | ¿Cobras o facturas con impuestos (IVA)? | Preparar los precios con impuesto incluido, apagado al inicio. Confirmar con tu contador | Productos, ventas |
| 3 | ¿Solo Nicaragua y córdobas, o también dólares u otros países? | Una moneda por negocio; aceptar dólares como forma de pago después | Precios, caja |
| 4 | ¿Cuántas sucursales y empleados tendrá un cliente típico? | Diseñar para varias; empezar con una sucursal y hasta 5 personas | Roles, planes |
| 5 | ¿Una misma persona puede tener varios negocios? | Sí | Cuentas |

**Antes de la venta rápida**

| # | Pregunta | Recomendación si no hay preferencia |
|---|---|---|
| 6 | ¿Se puede vender sin existencias registradas? | Avisar y permitir solo al dueño; configurable |
| 7 | ¿Imprimes tickets? ¿Con qué impresora y teléfono? | Empezar con comprobante por WhatsApp. En iPhone, imprimir por Bluetooth desde la web no es posible y exigiría otra solución |
| 8 | ¿El cajero puede dar descuentos? | Hasta 10 %; más, con PIN del dueño |
| 9 | ¿Cómo manejas cambios y devoluciones? | Cambio por otro producto o saldo a favor; efectivo solo con autorización |
| 10 | ¿Das precios distintos según el tipo de cliente? | Un precio por producto, más precio por mayor según la cantidad |
| 11 | ¿Aceptas abonos a una deuda? | Sí, varios abonos. Hoy solo se puede cobrar el saldo completo |

**Más adelante**

| # | Pregunta | Recomendación si no hay preferencia |
|---|---|---|
| 12 | ¿Cada cajero cuenta su caja, o hay una por local? | Un turno por persona |
| 13 | ¿Tienes tus productos en un Excel? | Compártelo para diseñar la importación con datos reales |
| 14 | ¿El precio de tu servicio dependerá de empleados o sucursales? | Decidirlo antes de E4 |
| 15 | ¿Cuándo se activa la API en Go en producción? Es requisito del paso C3 de datos.md: desde ahí la app ya no puede trabajar con Supabase directo | Tras una o dos semanas estables en staging con negocios reales |

## Cruce con datos.md

Los diez puntos que surgieron al cruzar ambos documentos (presentaciones y libra, existencias negativas, costo de las pacas, saldo a favor, pagos tardíos, mercancía en camino, datos de cada empleado, recepción sin costos, códigos de barras por negocio y X-Tenant-Id) ya están resueltos en [datos.md](datos.md).
