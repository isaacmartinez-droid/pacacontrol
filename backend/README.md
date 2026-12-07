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
| `GET /healthz`, `GET /v1/me` | listo |
| `GET /v1/dashboard` | listo |
| `GET /v1/sales`, `/v1/sales/{id}`, `/v1/purchases`, `/v1/purchases/{id}`, `/v1/customers`, `/v1/customers/{id}`, `/v1/expenses`, `/v1/inventory`, `/v1/settings` | listo, con paginación por cursor |
| `GET /v1/alerts`, `/v1/cash-reconciliations`, `/v1/cash-reconciliations/preview`, `/v1/expenses/summary`, `/v1/daily-summaries`, `/v1/damaged-products`, `/v1/history` | listo |
| Escrituras (Fase 2) | diseño en `spec/escrituras.md`; sin implementar |

Los cálculos viven en `internal/finance` como funciones puras y se verifican contra los casos de oro de `spec/fixtures`, generados con el JS actual (`node spec/generate-fixtures.mjs --check`).
