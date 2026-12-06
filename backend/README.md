# API de ControlShop (Go)

Fase B del plan en [docs/critica/README.md](../docs/critica/README.md): API de lectura en Go sobre el esquema actual de Postgres. Durante la transición, los usuarios siguen entrando con Supabase Auth y la API verifica sus tokens.

## Cómo protege los datos

Cada petición abre una transacción con `role authenticated` y el `sub` del usuario (`db.AsUser`), el mismo contexto que crea PostgREST. Así, las políticas RLS y las funciones existentes siguen aislando a cada negocio. Las variables son locales a la transacción, así que una conexión del pool nunca conserva la identidad de otro usuario.

El rol con el que conecta la API **no** debe ser `service_role` ni tener `BYPASSRLS`. En Supabase:

```sql
create role controlshop_api login password '<secreto>' noinherit;
grant authenticated to controlshop_api;
```

## Configuración

| Variable | Obligatoria | Descripción |
|---|---|---|
| `DATABASE_URL` | sí | Conexión a Postgres con el rol `controlshop_api` |
| `SUPABASE_URL` | sí | URL del proyecto, para el emisor y las llaves JWKS |
| `SUPABASE_JWT_SECRET` | no | Secreto HS256 heredado, solo si el proyecto aún no usa llaves asimétricas |
| `CORS_ORIGINS` | no | Orígenes permitidos separados por comas, por ejemplo `http://localhost:5173` |
| `API_ADDR` | no | Dirección de escucha; por defecto `:8080` |

## Comandos

```sh
go run ./cmd/api      # servidor
go test ./...         # pruebas: arrancan un Postgres 16 temporal con supabase/migrations
go vet ./...
```

La primera ejecución de las pruebas descarga los binarios de Postgres (~unos MB) a la caché de `embedded-postgres`. Las pruebas nunca se conectan a Supabase.

## Endpoints

| Ruta | Estado |
|---|---|
| `GET /healthz` | listo |
| `GET /v1/me` | listo |
| Resto de la Fase B | según `openapi/openapi.yaml` y `spec/calculos.md` |
