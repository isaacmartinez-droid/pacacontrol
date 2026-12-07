package httpapi

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

type dashboardResponse struct {
	Date            finance.DateKey   `json:"date"`
	Period          finance.Period    `json:"period"`
	StartDate       finance.DateKey   `json:"startDate"`
	Financials      finance.Dashboard `json:"financials"`
	AvailablePieces int64             `json:"availablePieces"`
	DamagedPieces   int64             `json:"damagedPieces"`
	AutomaticBaleID *string           `json:"automaticBaleId"`
	// Mismos formatos que /v1/purchases/{id} y /v1/sales.
	ActiveBale  *purchaseWithFinancials `json:"activeBale"`
	RecentSales []saleDTO               `json:"recentSales"`
}

// dashboardRecentSales es el máximo que fija el contrato; el resto se pide a
// /v1/sales?baleId=.
const dashboardRecentSales = 5

// dashboardClock es reemplazable en pruebas.
var dashboardClock = time.Now

func (s *Server) getDashboard(w http.ResponseWriter, r *http.Request) {
	loc := finance.Managua
	q := r.URL.Query()
	current := dashboardClock()
	today := finance.BusinessDateKey(current, loc)

	reference := current
	if raw := q.Get("date"); raw != "" {
		d, err := time.ParseInLocation(time.DateOnly, raw, loc)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_parameter", "La fecha debe tener el formato AAAA-MM-DD.")
			return
		}
		if finance.DateKey(raw) > today {
			writeError(w, http.StatusBadRequest, "invalid_parameter", "La fecha no puede ser futura.")
			return
		}
		if finance.DateKey(raw) < today {
			// Solo importa la fecha: los pagos de ese día cuentan completos.
			reference = d.Add(12 * time.Hour)
		}
	}
	period := finance.Period(q.Get("period"))
	if period != "" && !period.Valid() {
		writeError(w, http.StatusBadRequest, "invalid_parameter", "El período debe ser today, week o month.")
		return
	}
	baleID := q.Get("baleId")
	if baleID != "" && !validUUIDParam(baleID) {
		writeError(w, http.StatusBadRequest, "invalid_parameter", "baleId no es un identificador válido.")
		return
	}

	var resp dashboardResponse
	err := s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		if period == "" {
			p, err := loadDashboardPeriod(r.Context(), tx)
			if err != nil {
				return err
			}
			period = p
		}
		rng := finance.NewPeriodRange(period, reference, loc)
		in, pieces, damaged, err := loadDashboardInput(r.Context(), tx, rng, loc)
		if err != nil {
			return err
		}
		resp = dashboardResponse{
			Date: rng.End, Period: period, StartDate: rng.Start,
			Financials:      finance.CalculateDashboard(in, period, reference, baleID, loc),
			AvailablePieces: pieces, DamagedPieces: damaged, RecentSales: []saleDTO{},
		}
		if b, ok := finance.ActiveBale(in.Bales, ""); ok {
			resp.AutomaticBaleID = &b.ID
		}
		active, ok := finance.ActiveBale(in.Bales, baleID)
		if !ok {
			return nil
		}
		// Misma transacción Snapshot: la compra y sus ventas coinciden con
		// los indicadores.
		purchases, _, err := loadPurchasesWithFinancials(r.Context(), tx, []string{active.ID})
		if err != nil {
			return err
		}
		if len(purchases) == 1 {
			resp.ActiveBale = &purchases[0]
		}
		sales, err := loadSales(r.Context(), tx, saleQuery{BaleID: active.ID, Limit: dashboardRecentSales})
		if err != nil {
			return err
		}
		if sales != nil {
			resp.RecentSales = sales
		}
		return nil
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func loadDashboardPeriod(ctx context.Context, tx pgx.Tx) (finance.Period, error) {
	var p string
	err := tx.QueryRow(ctx, `select dashboard_period from public.business_settings limit 1`).Scan(&p)
	if err == pgx.ErrNoRows || !finance.Period(p).Valid() {
		return finance.PeriodMonth, nil // mismo valor por defecto que businessSettings.js
	}
	return finance.Period(p), err
}

// loadDashboardInput carga solo lo que puede cambiar algún indicador. Una
// venta fuera del período, sin cobros en el período, sin saldo y sin entrega
// pendiente aporta cero a todos, así que no se lee. CalculateDashboard vuelve
// a aplicar los filtros, de modo que este recorte solo afecta al rendimiento.
func loadDashboardInput(ctx context.Context, tx pgx.Tx, rng finance.PeriodRange, loc *time.Location) (finance.DashboardInput, int64, int64, error) {
	var in finance.DashboardInput
	start, err := time.ParseInLocation(time.DateOnly, string(rng.Start), loc)
	if err != nil {
		return in, 0, 0, err
	}
	endDay, err := time.ParseInLocation(time.DateOnly, string(rng.End), loc)
	if err != nil {
		return in, 0, 0, err
	}
	end := endDay.AddDate(0, 0, 1)

	rows, err := tx.Query(ctx, `
		with s as (
		  select s.*,
		    coalesce(s.fulfillment_method, case when s.delivery_cost > 0 then 'delivery' else 'pickup' end) as fm,
		    case when s.delivery_status in ('to_prepare','ready','on_the_way','delivered') then s.delivery_status else 'to_prepare' end as ds,
		    coalesce(s.first_payment_method, case when s.paid_amount > 0 then s.payment_method end) as fp_method,
		    coalesce(s.first_payment_at, case when s.paid_amount > 0 then s.sold_at end) as fp_at
		  from public.sales s
		)
		select s.id::text, s.sold_at, s.total::text,
		  (s.total - s.estimated_merchandise_cost - s.delivery_cost)::text,
		  greatest(0, s.total - s.paid_amount)::text,
		  s.first_payment_amount::text, s.fp_method, s.fp_at,
		  s.second_payment_amount::text, s.second_payment_method, s.second_payment_at,
		  s.fm, s.ds,
		  coalesce((
		    select bool_and(b.archived_at is not null)
		    from public.sale_items si
		    left join public.sale_item_allocations a on a.sale_item_id = si.id
		    left join public.bale_inventory bi on bi.id = a.bale_inventory_id
		    left join public.bales b on b.id = bi.bale_id
		    where si.sale_id = s.id), false)
		from s
		where (s.sold_at >= $1 and s.sold_at < $2)
		   or s.paid_amount < s.total
		   or (s.fm = 'delivery' and s.ds <> 'delivered')
		   or (s.fp_at >= $1 and s.fp_at < $2)
		   or (s.second_payment_at >= $1 and s.second_payment_at < $2)
		   or exists (select 1 from public.sale_additional_payments p
		              where p.sale_id = s.id and p.paid_at >= $1 and p.paid_at < $2)`, start, end)
	if err != nil {
		return in, 0, 0, err
	}
	index := map[string]int{}
	var ids []string
	for rows.Next() {
		var (
			id                                          string
			sale                                        finance.Sale
			total, profit, balance, firstAmt, secondAmt string
			firstMethod, secondMethod                   *string
			firstAt, secondAt                           *time.Time
		)
		if err := rows.Scan(&id, &sale.SoldAt, &total, &profit, &balance, &firstAmt, &firstMethod, &firstAt,
			&secondAmt, &secondMethod, &secondAt, &sale.FulfillmentMethod, &sale.DeliveryStatus, &sale.IsArchived); err != nil {
			rows.Close()
			return in, 0, 0, err
		}
		sale.Total, sale.EstimatedProfit, sale.Balance = dbMoney(total), dbMoney(profit), dbMoney(balance)
		sale.Payments = []finance.Payment{dashPayment(firstAmt, firstMethod, firstAt), dashPayment(secondAmt, secondMethod, secondAt)}
		index[id] = len(in.Sales)
		ids = append(ids, id)
		in.Sales = append(in.Sales, sale)
	}
	if err := rows.Err(); err != nil {
		return in, 0, 0, err
	}

	if len(ids) > 0 {
		rows, err = tx.Query(ctx, `select sale_id::text, amount::text, method, paid_at
			from public.sale_additional_payments where sale_id = any($1::uuid[])`, ids)
		if err != nil {
			return in, 0, 0, err
		}
		for rows.Next() {
			var saleID, amount, method string
			var at time.Time
			if err := rows.Scan(&saleID, &amount, &method, &at); err != nil {
				rows.Close()
				return in, 0, 0, err
			}
			i := index[saleID]
			in.Sales[i].Payments = append(in.Sales[i].Payments, finance.Payment{Amount: dbMoney(amount), Method: method, At: at})
		}
		if err := rows.Err(); err != nil {
			return in, 0, 0, err
		}
	}

	rows, err = tx.Query(ctx, `select expense_date::text, amount::text from public.expenses
		where expense_date between $1::date and $2::date`, string(rng.Start), string(rng.End))
	if err != nil {
		return in, 0, 0, err
	}
	for rows.Next() {
		var date, amount string
		if err := rows.Scan(&date, &amount); err != nil {
			rows.Close()
			return in, 0, 0, err
		}
		in.Expenses = append(in.Expenses, finance.Expense{Date: finance.DateKey(date), Amount: dbMoney(amount)})
	}
	if err := rows.Err(); err != nil {
		return in, 0, 0, err
	}

	rows, err = tx.Query(ctx, `select monthly_amount::text, is_active from public.monthly_expense_commitments`)
	if err != nil {
		return in, 0, 0, err
	}
	for rows.Next() {
		var amount string
		var active bool
		if err := rows.Scan(&amount, &active); err != nil {
			rows.Close()
			return in, 0, 0, err
		}
		in.MonthlyExpenses = append(in.MonthlyExpenses, finance.MonthlyExpense{Amount: dbMoney(amount), IsActive: active})
	}
	if err := rows.Err(); err != nil {
		return in, 0, 0, err
	}

	var damaged int64
	rows, err = tx.Query(ctx, `select id::text, code, purchase_date::text, created_at, available_pieces, damaged_pieces,
		archived_at is not null, purchase_cost::text, transport_cost::text, other_expenses::text
		from public.bale_summary`)
	if err != nil {
		return in, 0, 0, err
	}
	for rows.Next() {
		var b finance.Bale
		var date, cost, transport, other string
		var damagedPieces int64
		if err := rows.Scan(&b.ID, &b.Code, &date, &b.CreatedAt, &b.AvailablePieces, &damagedPieces,
			&b.IsArchived, &cost, &transport, &other); err != nil {
			rows.Close()
			return in, 0, 0, err
		}
		b.PurchaseDate = finance.DateKey(date)
		b.PurchaseCost, b.Transport, b.OtherExpenses = dbMoney(cost), dbMoney(transport), dbMoney(other)
		if !b.IsArchived {
			damaged += damagedPieces
		}
		in.Bales = append(in.Bales, b)
	}
	if err := rows.Err(); err != nil {
		return in, 0, 0, err
	}

	rows, err = tx.Query(ctx, `select available_quantity, estimated_unit_cost::text,
		is_active is distinct from false and bale_archived_at is null
		from public.bale_inventory_pricing`)
	if err != nil {
		return in, 0, 0, err
	}
	for rows.Next() {
		var l finance.InventoryLine
		var cost string
		if err := rows.Scan(&l.AvailablePieces, &cost, &l.IsActive); err != nil {
			rows.Close()
			return in, 0, 0, err
		}
		l.EstimatedUnitCost = dbMoney(cost)
		in.Inventory = append(in.Inventory, l)
	}
	if err := rows.Err(); err != nil {
		return in, 0, 0, err
	}

	var pieces int64
	if err := tx.QueryRow(ctx, `select coalesce(sum(available_pieces), 0) from public.inventory_summary`).Scan(&pieces); err != nil {
		return in, 0, 0, err
	}
	return in, pieces, damaged, nil
}

// dbMoney convierte un numeric leído como texto. La base garantiza el formato,
// así que un error aquí es un defecto y se trata como cero.
func dbMoney(s string) finance.Money {
	m, _ := finance.NewMoney(s)
	return m
}

func dashPayment(amount string, method *string, at *time.Time) finance.Payment {
	p := finance.Payment{Amount: dbMoney(amount)}
	if method != nil {
		p.Method = *method
	}
	if at != nil {
		p.At = *at
	}
	return p
}

func validUUIDParam(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
				return false
			}
		}
	}
	return true
}
