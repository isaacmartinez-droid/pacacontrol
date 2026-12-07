package httpapi

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/auth"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
)

var errAccountInactive = errors.New("cuenta sin acceso activo")

// resolveAccess comprueba la cuenta y elige el negocio en una sola consulta,
// y deja el negocio en app.tenant_id (SET LOCAL) para current_tenant_id().
//
//   - Con X-Tenant-Id: ese negocio, si la persona tiene membresía activa.
//   - Sin cabecera: su único negocio; con varios hay que elegir.
const resolveAccess = `
with mine as (
  select m.tenant_id from public.memberships m
  where m.user_id = auth.uid() and m.status = 'active'
), pick as (
  select tenant_id from mine
  where tenant_id = $1::uuid or ($1::uuid is null and (select count(*) from mine) = 1)
)
select public.current_account_is_active(),
       (select count(*) from mine),
       coalesce(p.tenant_id::text, ''),
       set_config('app.tenant_id', coalesce(p.tenant_id::text, ''), true)
from (select 1) one
left join pick p on true`

// asActiveUser es la puerta de todas las rutas de negocio (todas salvo /v1/me).
// Con RLS, una cuenta suspendida recibiría listas vacías con 200 y la app
// mostraría un negocio "vacío"; aquí se responde 403 explícito. La comprobación
// va dentro de la misma transacción para no gastar otra ida a la base.
func (s *Server) asActiveUser(ctx context.Context, mode db.Mode, fn func(pgx.Tx) error) error {
	return s.asTenant(ctx, mode, func(tx pgx.Tx, _ string) error { return fn(tx) })
}

// asTenant es asActiveUser con el id del negocio resuelto.
func (s *Server) asTenant(ctx context.Context, mode db.Mode, fn func(tx pgx.Tx, tenantID string) error) error {
	return s.db.AsUser(ctx, auth.UserID(ctx), mode, func(tx pgx.Tx) error {
		var requested *string
		if t := requestedTenant(ctx); t != "" {
			requested = &t
		}
		var (
			active            bool
			count             int
			tenantID, ignored string
		)
		if err := tx.QueryRow(ctx, resolveAccess, requested).Scan(&active, &count, &tenantID, &ignored); err != nil {
			return err
		}
		switch {
		case !active:
			return errAccountInactive
		case tenantID != "":
			return fn(tx, tenantID)
		case requested != nil:
			return errTenantForbidden
		case count == 0:
			return errNoTenant
		default:
			return errTenantRequired
		}
	})
}

// handleDataError traduce los errores comunes de las rutas de negocio.
func (s *Server) handleDataError(w http.ResponseWriter, r *http.Request, err error) {
	if tenantError(w, err) {
		return
	}
	switch {
	case errors.Is(err, errAccountInactive):
		writeError(w, http.StatusForbidden, "account_inactive", "Esta cuenta no tiene acceso activo.")
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "not_found", "No encontramos ese registro.")
	default:
		s.internalError(w, r, err)
	}
}
