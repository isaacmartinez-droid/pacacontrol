# Recuperar el acceso con un enlace de nueva contraseña

Fecha: 6 de diciembre de 2026.

## Decisión

Las cuentas usan un usuario `nombre.apellido` sin correo real, así que no
existe "te enviamos un correo". Tampoco se crean ni se comparten contraseñas
desde Supabase. Cuando alguien olvida su contraseña, el administrador genera un
enlace de un solo uso y la persona define una nueva. Sigue el mismo modelo de
seguridad que las [invitaciones](altas-cuentas-por-invitacion.md).

## Flujo

1. En `/acceder`, la persona toca **¿Olvidaste tu contraseña?** y ve a quién
   pedir el enlace. Todavía no hay un número de soporte en la app.
2. El administrador abre el expediente de la cuenta y usa **Recuperar acceso >
   Crear enlace para nueva contraseña**. Confirma y copia el mensaje listo para
   enviar.
3. La persona abre `/restablecer/{código}`, escribe la nueva contraseña (10 a
   128 caracteres) y entra directamente a su cuenta. Si en ese navegador había
   otra sesión abierta, se le avisa y se cierra al guardar.

## Reglas

- El enlace vence en 24 horas y solo se usa una vez.
- Crear un enlace nuevo revoca el anterior de la misma cuenta.
- La base guarda solo la huella SHA-256 del código y una pista de 8 caracteres;
  el enlace completo se muestra una sola vez.
- No se generan enlaces para cuentas administrativas (`admin` o `internal`) ni
  para cuentas cerradas. Una cuenta suspendida sí puede recuperar su contraseña,
  pero sigue suspendida.
- Al usarse, se cierran las sesiones abiertas en otros dispositivos (si Supabase
  permite borrar `auth.sessions` desde la función; si no, vencen solas).
- Se registran los eventos `password_reset_link_created` y
  `password_reset_completed` en la auditoría de la cuenta.

## Piezas

- Migración `20261206000000_password_reset_links.sql`: tabla
  `password_reset_links` y RPC `admin_create_password_reset_link` (solo
  administradores) más `preview/claim/release/complete_password_reset` (solo
  `service_role`).
- Edge Function `activate-account`: acciones `reset-preview` y `reset`. Usa los
  mismos orígenes permitidos (`ALLOWED_ACTIVATION_ORIGINS`).
- App: `src/pages/ResetPasswordPage.jsx` y ayuda en `src/pages/AuthPage.jsx`.
- Portal: `admin/src/components/PasswordResetPanel.jsx`.

## Despliegue

En cada proyecto (primero pruebas, después clientes):

1. Ejecutar en SQL Editor el contenido de
   `supabase/migrations/20261206000000_password_reset_links.sql`.
2. Volver a desplegar `activate-account`.
3. Publicar la app y el portal.

Si se publica la app antes de aplicar la migración, la activación sigue
funcionando; solo los enlaces de nueva contraseña responden con error.

## Prueba remota

1. Crear el enlace desde el expediente de una cuenta de prueba.
2. Abrirlo en un navegador limpio, definir la contraseña y comprobar que entra.
3. Abrir el mismo enlace otra vez: debe rechazarse.
4. Crear dos enlaces seguidos: el primero debe rechazarse.
5. Comprobar que la contraseña anterior ya no sirve y que el expediente muestra
   "Contraseña restablecida".
