package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

type alertsResponse struct {
	Items []finance.Alert `json:"items"`
}

func (s *Server) listAlerts(w http.ResponseWriter, r *http.Request) {
	loc := finance.Managua
	settings, err := alertsSettings(r)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var resp alertsResponse
	err = s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		in, err := alertsLoadInput(r.Context(), tx)
		if err != nil {
			return err
		}
		resp.Items = finance.BuildAlerts(in, settings, dashboardClock(), loc)
		return nil
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// alertsSettings lee los límites del dispositivo. A diferencia de
// finance.NormalizeAlertSettings, un valor inválido es un error del cliente.
func alertsSettings(r *http.Request) (finance.AlertSettings, error) {
	out := finance.DefaultAlertSettings()
	for _, p := range []struct {
		name   string
		target *bool
	}{
		{"stockEnabled", &out.StockEnabled}, {"deliveryEnabled", &out.DeliveryEnabled},
		{"debtEnabled", &out.DebtEnabled}, {"damageEnabled", &out.DamageEnabled},
	} {
		value, err := queryBool(r, p.name)
		if err != nil {
			return out, err
		}
		if value != nil {
			*p.target = *value
		}
	}
	for _, p := range []struct {
		name     string
		min, max int64
		target   *int64
	}{
		{"stockLimit", 0, 10000, &out.StockLimit}, {"deliveryHours", 1, 720, &out.DeliveryHours},
		{"damagePercent", 1, 100, &out.DamagePercent},
	} {
		value, err := queryIntRange(r.URL.Query(), p.name, *p.target, p.min, p.max)
		if err != nil {
			return out, err
		}
		*p.target = value
	}
	return out, nil
}

// queryIntRange lee un entero opcional dentro de [low, high].
func queryIntRange(q url.Values, name string, fallback, low, high int64) (int64, error) {
	if !q.Has(name) {
		return fallback, nil
	}
	n, err := strconv.ParseInt(q.Get(name), 10, 64)
	if err != nil || n < low || n > high {
		return fallback, badParam(fmt.Sprintf("%s debe ser un entero entre %d y %d.", name, low, high))
	}
	return n, nil
}

// alertsLoadInput lee solo las ventas que pueden generar un aviso: con saldo,
// o pagadas y con un envío sin preparar. BuildAlerts repite todas las
// condiciones, así que el recorte solo afecta al rendimiento.
func alertsLoadInput(ctx context.Context, tx pgx.Tx) (finance.AlertsInput, error) {
	var in finance.AlertsInput
	var vocabulary []byte
	err := tx.QueryRow(ctx, `select vocabulary::text from public.business_profiles where owner_id = (select auth.uid())`).Scan(&vocabulary)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return in, err
	}
	if len(vocabulary) > 0 {
		// Un vocabulario con tipos inesperados no debe ocultar las alertas:
		// Normalize completa lo que falte.
		_ = json.Unmarshal(vocabulary, &in.Vocabulary)
	}

	rows, err := tx.Query(ctx, `select category_id::text, name, received_pieces, available_pieces
		from public.inventory_summary where owner_id = (select auth.uid())`)
	if err != nil {
		return in, err
	}
	in.Categories, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (c finance.AlertCategory, err error) {
		err = row.Scan(&c.ID, &c.Name, &c.ReceivedPieces, &c.AvailablePieces)
		return c, err
	})
	if err != nil {
		return in, err
	}

	rows, err = tx.Query(ctx, `select id::text, code, received_pieces, sold_pieces, damaged_pieces, available_pieces
		from public.bale_summary where owner_id = (select auth.uid()) and archived_at is null`)
	if err != nil {
		return in, err
	}
	in.Bales, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (b finance.AlertBale, err error) {
		err = row.Scan(&b.ID, &b.Code, &b.ReceivedPieces, &b.SoldPieces, &b.DamagedPieces, &b.AvailablePieces)
		return b, err
	})
	if err != nil {
		return in, err
	}

	rows, err = tx.Query(ctx, `select s.id::text, s.customer_id::text, c.name, s.fulfillment_method, s.delivery_status,
		  s.payment_status, s.sold_at,
		  coalesce(s.last_additional_payment_at, s.second_payment_at, s.first_payment_at, s.sold_at),
		  greatest(0, s.total - s.paid_amount)::text, `+saleArchivedSQL+`
		from public.sales s
		join public.customers c on c.id = s.customer_id
		where s.owner_id = (select auth.uid())
		  and (s.paid_amount < s.total
		    or (s.payment_status = 'paid' and s.fulfillment_method = 'delivery' and s.delivery_status = 'to_prepare'))
		order by s.sold_at, s.id`)
	if err != nil {
		return in, err
	}
	in.Sales, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (a finance.AlertSale, err error) {
		var lastPaymentAt time.Time
		err = row.Scan(&a.ID, &a.CustomerID, &a.CustomerName, &a.FulfillmentMethod, &a.DeliveryStatus,
			&a.PaymentStatus, &a.SoldAt, &lastPaymentAt, money(&a.Balance), &a.IsArchived)
		a.LastPaymentAt = lastPaymentAt
		return a, err
	})
	return in, err
}
