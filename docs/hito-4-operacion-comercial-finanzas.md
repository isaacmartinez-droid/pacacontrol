# Hito 4: operación comercial y finanzas internas

Fecha de decisión: 24 de septiembre de 2026.

## Propósito

Preparar ControlShop para una validación comercial controlada, sin cobro
automático y sin abandonar los planes gratuitos actuales mientras el producto se
continúa probando. Este hito convierte las reglas comerciales en datos,
controles y pantallas auditables.

No constituye el lanzamiento público ni obliga a contratar Vercel Pro o
Supabase Pro. Es la preparación para poder hacerlo con seguridad cuando existan
clientes reales.

## Reglas iniciales acordadas

| Regla | Decisión inicial |
| --- | --- |
| Moneda de venta | Córdoba nicaragüense (`NIO`) |
| Plan estándar | C$750 por mes |
| Prueba | 15 días, una vez por negocio |
| Fundadores | C$400 por mes, primeras 5 cuentas, por 6 meses |
| Cobro | Mensual adelantado y confirmado manualmente |
| Gracia | 3 días después del vencimiento |
| Suspensión | Al finalizar la gracia si no existe pago confirmado |
| Renovación automática | No se implementa en esta etapa |
| Retención al cierre | Datos operativos por 5 meses, sujetos al cierre legal del Hito 5 |

El precio fundador, sus límites y su duración se mostrarán antes de activar la
cuenta. Ningún descuento será permanente ni se otorgará por una promesa de
referido: un crédito por referido solo podrá aplicarse cuando la nueva cuenta
complete su primer período pagado.

## Límites de la primera versión

- No se almacenan tarjetas, cuentas bancarias ni datos sensibles de pago.
- No se integra una pasarela ni se generan cargos automáticos.
- Un administrador registra únicamente la confirmación de un pago recibido y
  una referencia mínima no sensible.
- El cliente no pierde sus datos al vencer; primero recibe avisos, período de
  gracia, suspensión y opción de contactar soporte.
- Este hito no declara que el proveedor sea una sociedad mercantil. Los textos
  definitivos del Hito 5 identificarán a la persona natural operadora.

## Subhitos y orden de ejecución

### H4.1. Base comercial de cuentas

Crear un modelo de suscripción separado de `profiles`, con importes enteros en
centavos, moneda, período, condición fundadora, inicio, próximo vencimiento,
estado y fecha final de prueba. Las reglas sensibles viven en funciones SQL con
autorización administrativa; el navegador no puede modificar tablas ni calcular
la vigencia como autoridad.

También se migrará la activación por invitación para que una prueba nueva dure
15 días de forma explícita, en lugar de depender del valor histórico de 30 días.

Condición de salida: una cuenta puede tener un plan comercial y una fecha de
renovación inequívocos, sin alterar cuentas existentes ni cobrar nada.

### H4.2. Libro de cobros manual

Crear un libro inmutable de movimientos administrativos: cargo programado,
pago confirmado, crédito por campaña o referido, ajuste, extensión, suspensión
y reactivación. Cada movimiento guarda importe, moneda, período, fecha efectiva,
nota interna mínima, administrador responsable y vínculo con la cuenta.

Una confirmación de pago debe renovar la fecha siguiente de forma transaccional.
No se editará ni borrará un pago; una corrección será un movimiento compensatorio
auditado.

Condición de salida: el administrador puede explicar por qué una cuenta está
activa y qué pagos o créditos sustentan su próximo vencimiento.

### H4.3. Portal administrativo: Cobros y Finanzas

Transformar la vista provisional de Cobros en dos áreas:

1. **Cobros:** cuentas en prueba, próximas a vencer, en gracia, suspendidas y
   pagos pendientes de confirmar.
2. **Finanzas:** ingreso mensual esperado, ingreso cobrado, pendiente, créditos,
   costos operativos manuales, resultado operativo estimado y meses de reserva.

Finanzas describe la operación de ControlShop, no la caja ni las ventas de un
cliente. Los totales se calculan desde el libro de movimientos; nunca se editan
como un número aislado en una tarjeta.

Condición de salida: una cuenta de prueba y cinco escenarios simulados permiten
ver que los indicadores concilian con el libro de cobros.

### H4.4. Avisos, gracia y suspensión

Implementar avisos persistentes a los 7, 3 y 1 día, y al vencer. Los avisos
aparecen siempre dentro de la aplicación; push es opcional y solo se intenta si
el dispositivo se suscribió. El servidor registra cada emisión para evitar
duplicados y usa `America/Managua` como calendario comercial.

Al vencer, la cuenta entra en gracia por 3 días. Después se suspende mediante
una acción de servidor auditada. La pantalla de estado permite contactar soporte
y prepara la futura exportación de datos, pero no permite nuevas operaciones.

Condición de salida: pruebas automatizadas cubren el ciclo completo de prueba,
vencimiento, gracia, pago, suspensión y reactivación.

### H4.5. Promociones y códigos

Después de que cobros y vencimientos funcionen, añadir campañas separadas de
invitaciones: código almacenado con hash, vigencia, límite de usos, elegibilidad,
redenciones y revocación. Los descuentos se aplican como créditos auditados, no
como cambios manuales ocultos del precio.

Condición de salida: una campaña puede crear pruebas o créditos con límites,
sin crear administradores ni exponer códigos almacenados.

## Pruebas obligatorias antes de producción

- Cuenta normal no puede leer ni escribir información comercial de ninguna otra
  cuenta.
- Administrador no puede registrar importes negativos, monedas no permitidas ni
  fechas incoherentes.
- Un mismo pago no se confirma dos veces.
- La fecha de próximo cobro no se adelanta por error al registrar un pago.
- Un aviso se emite una vez por evento y se puede volver a intentar de forma
  segura si el envío falla.
- Suspender, reactivar, extender y acreditar dejan evidencia con actor y fecha.
- Los totales de Finanzas se reconstruyen desde el libro de movimientos.
- Recorrido visual en teléfono, tableta y escritorio del portal administrativo.

## Dependencias y orden posterior

H4.1 a H4.4 deben completarse antes de cobrar a clientes. H4.5 puede esperar a
una campaña pública. El Hito 5 tomará estas reglas como hechos comerciales para
redactar términos, privacidad, soporte, cancelación y eliminación de datos. El
Hito 6 de productos y variantes continúa separado para no poner en riesgo la
operación comercial.

