# Nueva producción en la cuenta actual de Supabase

Fecha: 7 de diciembre de 2026.

## Decisión

El proyecto de producción anterior (`nqwnvxjnkprwwkxtczgm`) quedó en una cuenta
sin acceso y no tenía clientes reales. Se crea una producción nueva en la cuenta
actual, instalada desde cero con todas las migraciones. Las cuentas anteriores
no se migran.

## Pasos

Marca cada paso al terminarlo. Ninguno toca el proyecto de pruebas.

### 1. Crear el proyecto (dueño)

- Supabase > New project, en la misma organización que `controlshop-pruebas`.
- Nombre: `controlshop`. Región: East US (la misma de pruebas).
- Guarda la contraseña de la base en un gestor de contraseñas; no se comparte.
- Anota la **referencia** del proyecto (aparece en la URL del panel).

### 2. Instalar la base (dueño)

- Confirma en el SQL Editor que el proyecto es `controlshop`, no pruebas.
- Pega y ejecuta completo
  [install_production_new.sql](../supabase/setup/install_production_new.sql).
  Es una sola transacción: si algo falla, no queda nada a medias.
- Authentication > Sign In / Providers: desactiva **Allow new users to sign up** y
  deja Email habilitado.

### 3. Primer administrador (dueño)

- Authentication > Users > Add user > Create new user:
  - correo: `isaac.martinez@<REFERENCIA>.supabase.co`
  - contraseña nueva, larga, solo tuya; marca **Auto Confirm User**.
- SQL Editor:

  ```sql
  update public.profiles
  set access_status = 'active', service_plan = 'internal', account_role = 'admin'
  where id = (select id from auth.users where email = 'isaac.martinez@<REFERENCIA>.supabase.co');
  ```

### 4. Función de activación y recuperación (Claude, con permiso)

```sh
npx --yes supabase@latest functions deploy activate-account --project-ref <REFERENCIA> --yes
npx --yes supabase@latest secrets set --project-ref <REFERENCIA> ALLOWED_ACTIVATION_ORIGINS=https://pacacontrol.vercel.app --yes
```

### 5. Tareas programadas (dueño)

- Cierre diario: ejecuta [daily_summary_cron.sql](../supabase/setup/daily_summary_cron.sql).
- Ciclo comercial (avisos de prueba, gracia y suspensión): en Vault crea
  `pacacontrol_push_url` = `https://pacacontrol.vercel.app/api/push-dispatch` y
  `pacacontrol_push_cron_secret` = un texto aleatorio de 32+ caracteres; luego
  ejecuta [push_cron.sql](../supabase/setup/push_cron.sql). Funciona aunque las
  notificaciones push todavía no estén configuradas.

### 6. Variables en Vercel (dueño)

Proyecto de la app (`pacacontrol`), entorno Production:

| Variable | Valor |
|---|---|
| `VITE_SUPABASE_URL` | `https://<REFERENCIA>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | clave publicable del proyecto nuevo |
| `VITE_ADMIN_APP_URL` | `https://controlshop-admin.vercel.app` |
| `SUPABASE_URL` | `https://<REFERENCIA>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | clave secreta (service_role) del proyecto nuevo |
| `PUSH_CRON_SECRET` | el mismo texto del paso 5 |

Proyecto del portal (`controlshop-admin`), entorno Production:

| Variable | Valor |
|---|---|
| `VITE_SUPABASE_URL` | `https://<REFERENCIA>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | clave publicable del proyecto nuevo |
| `VITE_CUSTOMER_APP_URL` | `https://pacacontrol.vercel.app` |

La clave secreta solo va en Vercel (nunca con prefijo `VITE_`) y nunca en el chat.

### 7. Publicar (Claude, con permiso)

Unir `feat/sesion-admin-e-hito4` a `main`. Vercel publica la app y el portal con
las variables nuevas.

### 8. Prueba final

1. Entrar al portal con `isaac.martinez`.
2. Crear una invitación de prueba con tu WhatsApp, abrirla en el teléfono,
   activar y completar el asistente.
3. Registrar una compra (debe ser PAC-0001) y una venta.
4. Desde el portal, crear un enlace de nueva contraseña y usarlo.
5. Cerrar o suspender la cuenta de prueba al terminar.
