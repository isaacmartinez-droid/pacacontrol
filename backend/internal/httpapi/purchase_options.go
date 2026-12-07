package httpapi

import (
	"net/http"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// purchaseOption es una compra resumida para los selectores: sin ventas ni
// finanzas, para que la lista completa pese poco en el celular.
type purchaseOption struct {
	ID              string        `json:"id"`
	Code            string        `json:"code"`
	PurchaseDate    string        `json:"purchaseDate"`
	IsArchived      bool          `json:"isArchived"`
	AvailablePieces int64         `json:"availablePieces"`
	Investment      finance.Money `json:"investment"`
}

// listPurchaseOptions devuelve todas las compras, las activas primero y luego
// de la más antigua a la más reciente (el orden de getActiveBale).
func (s *Server) listPurchaseOptions(w http.ResponseWriter, r *http.Request) {
	items := []purchaseOption{}
	err := s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		rows, err := tx.Query(r.Context(), `
			select id::text, code, purchase_date::text, archived_at is not null, available_pieces,
			  (purchase_cost + transport_cost + other_expenses)::text
			from public.bale_summary
			where owner_id = (select auth.uid())
			order by archived_at is not null, purchase_date, created_at, code`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var o purchaseOption
			var investment string
			if err := rows.Scan(&o.ID, &o.Code, &o.PurchaseDate, &o.IsArchived, &o.AvailablePieces, &investment); err != nil {
				return err
			}
			o.Investment = dbMoney(investment)
			items = append(items, o)
		}
		return rows.Err()
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}
