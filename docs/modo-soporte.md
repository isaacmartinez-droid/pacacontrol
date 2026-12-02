# Modo soporte de solo lectura

Fecha de decisión: 1 de diciembre de 2026.

Permite que un administrador consulte los datos de un negocio para darle
soporte, sin poder modificarlos y dejando evidencia de cada consulta.

## Decisiones acordadas

| Tema | Decisión |
| --- | --- |
| Autorización | El administrador escribe un motivo obligatorio (10 a 500 caracteres) |
| Transparencia | El negocio ve en su app la fecha y el motivo durante 7 días; no ve qué administrador fue |
| Duración | 30 minutos por sesión; se cierra sola o con «Cerrar soporte» |
| Clientes del negocio | Nombres visibles; teléfonos enmascarados (`•••• 12 34`); notas omitidas |
| Escritura | No existe ninguna función de escritura en modo soporte |

## Cómo funciona

1. En el expediente de la cuenta, sección **Modo soporte**, se escribe el motivo
   y se pulsa **Abrir modo soporte**.
2. `admin_start_support_session` valida que quien llama es administrador y que
   la cuenta es un negocio. Cierra cualquier sesión abierta del mismo
   administrador sobre ese negocio, crea una nueva de 30 minutos y registra
   `support_session_started` en `admin_account_events`.
3. Cada sección (resumen, compras, inventario, ventas, clientes, gastos, caja e
   historial) se lee con `admin_support_snapshot`. La función comprueba que la
   sesión está abierta, no venció y pertenece al administrador, y filtra
   siempre por el negocio de la sesión. Cada lectura se guarda en
   `support_access_log`.
4. `admin_end_support_session` cierra la sesión y registra
   `support_session_ended`.

Las políticas por fila de los negocios no cambian. El portal administrativo
sigue sin consultar tablas operativas directamente.

## Privacidad y auditoría

- Se omiten las notas de clientes y de pedidos, y los estados anteriores y
  posteriores del historial, porque pueden contener direcciones o teléfonos.
- Las listas se limitan a los 200 registros más recientes (50 arqueos).
- `support_sessions` y `support_access_log` no pueden editarse ni borrarse. La
  única actualización permitida es cerrar una sesión abierta. El borrado solo
  ocurre en cascada si se elimina definitivamente la cuenta.
- El negocio solo puede leer `id`, `reason`, `started_at`, `expires_at` y
  `ended_at` de sus propias sesiones. `admin_id` no le es accesible.

## Despliegue

Migración: `supabase/migrations/20261201000000_admin_support_sessions.sql`.

1. Aplicarla primero en staging (`knzumcxqwanbctthxgdx`; ya instalada el 1 de diciembre de 2026).
2. Probar con una cuenta admin y una de negocio: abrir soporte, recorrer las
   secciones, comprobar el teléfono enmascarado, cerrar, y ver el aviso en la
   app del negocio.
3. Aplicarla en producción (`nqwnvxjnkprwwkxtczgm`) y publicar ambos portales.

Sin la migración, el portal muestra un error al abrir soporte y la app del
negocio simplemente no muestra el aviso.

## Pruebas

- `tests/support-mode.postgres.test.js`: permisos, expiración, aislamiento
  entre negocios, enmascarado, auditoría inmutable y borrado en cascada.
- `admin/src/supportMode.test.js`: motivo, tiempo restante y fechas.
- `tests/admin-ui.smoke.mjs` y `tests/business-ui.smoke.mjs`: recorrido completo
  del portal y aviso al negocio.

## Pendiente para una fase posterior

- Paginación por servidor para negocios con más de 200 registros por sección.
- Lista completa de revisiones de soporte en Ajustes del negocio.
