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

// asActiveUser es la puerta de todas las rutas de negocio (todas salvo /v1/me).
// Con RLS, una cuenta suspendida recibiría listas vacías con 200 y la app
// mostraría un negocio "vacío"; aquí se responde 403 explícito. La comprobación
// va dentro de la misma transacción para no gastar otra ida a la base.
func (s *Server) asActiveUser(ctx context.Context, mode db.Mode, fn func(pgx.Tx) error) error {
	return s.db.AsUser(ctx, auth.UserID(ctx), mode, func(tx pgx.Tx) error {
		var active bool
		if err := tx.QueryRow(ctx, `select public.current_account_is_active()`).Scan(&active); err != nil {
			return err
		}
		if !active {
			return errAccountInactive
		}
		return fn(tx)
	})
}

// handleDataError traduce los errores comunes de las rutas de negocio.
func (s *Server) handleDataError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, errAccountInactive):
		writeError(w, http.StatusForbidden, "account_inactive", "Esta cuenta no tiene acceso activo.")
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "not_found", "No encontramos ese registro.")
	default:
		s.internalError(w, r, err)
	}
}
