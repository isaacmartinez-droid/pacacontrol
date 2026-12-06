package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strings"
)

// Negocio activo (Fase C, paso C1). La app lo envía en X-Tenant-Id; si falta
// y la persona pertenece a un solo negocio, se usa ese. asActiveUser lo
// resuelve en la misma transacción y lo fija en app.tenant_id para RLS.

const tenantHeader = "X-Tenant-Id"

type tenantCtxKey struct{}

var (
	errTenantForbidden = errors.New("sin acceso al negocio")
	errTenantRequired  = errors.New("falta elegir negocio")
	errNoTenant        = errors.New("la cuenta no tiene negocio")
)

// withRequestedTenant valida el formato de X-Tenant-Id antes de llegar a la
// base: un valor mal formado haría fallar el cast a uuid dentro de Postgres.
func withRequestedTenant(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := strings.TrimSpace(r.Header.Get(tenantHeader))
		if raw != "" && !validUUIDParam(raw) {
			writeError(w, http.StatusBadRequest, "invalid_tenant", "El negocio indicado no es válido.")
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), tenantCtxKey{}, strings.ToLower(raw))))
	})
}

// requestedTenant devuelve el negocio pedido en la cabecera, o "".
func requestedTenant(ctx context.Context) string {
	v, _ := ctx.Value(tenantCtxKey{}).(string)
	return v
}

// tenantError traduce los errores de resolución del negocio. ok es false si
// err no es uno de ellos.
func tenantError(w http.ResponseWriter, err error) bool {
	switch {
	case errors.Is(err, errTenantForbidden):
		writeError(w, http.StatusForbidden, "tenant_forbidden", "No tienes acceso a ese negocio.")
	case errors.Is(err, errNoTenant):
		writeError(w, http.StatusForbidden, "tenant_forbidden", "Esta cuenta todavía no tiene un negocio.")
	case errors.Is(err, errTenantRequired):
		writeError(w, http.StatusBadRequest, "tenant_required", "Elige con qué negocio quieres trabajar.")
	default:
		return false
	}
	return true
}
