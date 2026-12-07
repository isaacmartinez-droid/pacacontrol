package httpapi

import (
	"net/http"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

type categoryPrices struct {
	Economic finance.Money `json:"economic"`
	Standard finance.Money `json:"standard"`
	Premium  finance.Money `json:"premium"`
}

// categoryDTO es el esquema Category, leído de inventory_summary.
type categoryDTO struct {
	ID              string         `json:"id"`
	Name            string         `json:"name"`
	IsUserCreated   bool           `json:"isUserCreated"`
	ReceivedPieces  int64          `json:"receivedPieces"`
	AvailablePieces int64          `json:"availablePieces"`
	Prices          categoryPrices `json:"prices"`
}

type inventoryResponse struct {
	TotalAvailablePieces int64              `json:"totalAvailablePieces"`
	Categories           []categoryDTO      `json:"categories"`
	BaleInventory        []baleInventoryDTO `json:"baleInventory"`
}

func (s *Server) getInventory(w http.ResponseWriter, r *http.Request) {
	resp := inventoryResponse{Categories: []categoryDTO{}}
	err := s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		rows, err := tx.Query(r.Context(), `
			select category_id::text, name, is_user_created is true,
			  coalesce(received_pieces, 0), coalesce(available_pieces, 0),
			  economic_price::text, standard_price::text, premium_price::text
			from public.inventory_summary
			where owner_id = (select auth.uid())
			order by name, category_id`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var c categoryDTO
			if err := rows.Scan(&c.ID, &c.Name, &c.IsUserCreated, &c.ReceivedPieces, &c.AvailablePieces,
				money(&c.Prices.Economic), money(&c.Prices.Standard), money(&c.Prices.Premium)); err != nil {
				return err
			}
			// Igual que DashboardPage: suma de available_pieces de inventory_summary.
			resp.TotalAvailablePieces += c.AvailablePieces
			resp.Categories = append(resp.Categories, c)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		resp.BaleInventory, err = loadBaleInventory(r.Context(), tx,
			`p.is_active and p.bale_archived_at is null and p.available_quantity > 0`)
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}
