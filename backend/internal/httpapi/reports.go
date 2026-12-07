package httpapi

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// ---- resumen mensual de gastos ----

type reportMonthlyExpense struct {
	ID            string        `json:"id"`
	Concept       string        `json:"concept"`
	Category      string        `json:"category"`
	MonthlyAmount finance.Money `json:"monthlyAmount"`
	IsActive      bool          `json:"isActive"`
}

type expenseSummaryResponse struct {
	Month            string                 `json:"month"`
	Spent            finance.Money          `json:"spent"`
	Reserve          finance.Money          `json:"reserve"`
	ReserveRemaining finance.Money          `json:"reserveRemaining"`
	SalesProfit      finance.Money          `json:"salesProfit"`
	NetResult        finance.Money          `json:"netResult"`
	MovementCount    int                    `json:"movementCount"`
	MonthlyExpenses  []reportMonthlyExpense `json:"monthlyExpenses"`
}

func (s *Server) getExpenseSummary(w http.ResponseWriter, r *http.Request) {
	const monthLayout = "2006-01"
	loc := finance.Managua
	month := dashboardClock().In(loc).Format(monthLayout)
	if q := r.URL.Query(); q.Has("month") {
		month = q.Get("month")
	}
	start, err := time.ParseInLocation(monthLayout, month, loc)
	if err != nil {
		writeParamError(w, badParam("El mes debe tener el formato AAAA-MM."))
		return
	}
	end := start.AddDate(0, 1, 0)

	resp := expenseSummaryResponse{Month: month}
	err = s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		rows, err := tx.Query(r.Context(), `select id::text, expense_date::text, amount::text from public.expenses
			where owner_id = (select auth.uid()) and expense_date >= $1::text::date and expense_date < $2::text::date`,
			start.Format(time.DateOnly), end.Format(time.DateOnly))
		if err != nil {
			return err
		}
		expenses, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (e finance.ExpenseMovement, err error) {
			err = row.Scan(&e.ID, (*string)(&e.Date), money(&e.Amount))
			return e, err
		})
		if err != nil {
			return err
		}

		rows, err = tx.Query(r.Context(), `select id::text, concept, category, monthly_amount::text, is_active
			from public.monthly_expense_commitments where owner_id = (select auth.uid())
			order by created_at desc, id`)
		if err != nil {
			return err
		}
		resp.MonthlyExpenses, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (m reportMonthlyExpense, err error) {
			err = row.Scan(&m.ID, &m.Concept, &m.Category, money(&m.MonthlyAmount), &m.IsActive)
			return m, err
		})
		if err != nil {
			return err
		}

		if err := tx.QueryRow(r.Context(), `select coalesce(sum(total - estimated_merchandise_cost - delivery_cost), 0)::text
			from public.sales where owner_id = (select auth.uid()) and sold_at >= $1 and sold_at < $2`,
			start, end).Scan(money(&resp.SalesProfit)); err != nil {
			return err
		}

		var commitments []finance.MonthlyExpense
		for _, m := range resp.MonthlyExpenses {
			commitments = append(commitments, finance.MonthlyExpense{Amount: m.MonthlyAmount, IsActive: m.IsActive})
		}
		summary := finance.SummarizeExpenses(expenses, commitments, month)
		resp.Spent, resp.Reserve, resp.ReserveRemaining = summary.Spent, summary.Reserve, summary.ReserveRemaining
		resp.NetResult = resp.SalesProfit.Sub(summary.Spent)
		resp.MovementCount = len(summary.MovementIDs)
		return nil
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// ---- cierres diarios ----

type dailySummaryDTO struct {
	ID                  string        `json:"id"`
	Date                string        `json:"date"`
	SalesTotal          finance.Money `json:"salesTotal"`
	CashTotal           finance.Money `json:"cashTotal"`
	TransferTotal       finance.Money `json:"transferTotal"`
	CardTotal           finance.Money `json:"cardTotal"`
	OtherTotal          finance.Money `json:"otherTotal"`
	PiecesSold          int64         `json:"piecesSold"`
	DamagedPieces       int64         `json:"damagedPieces"`
	EstimatedCost       finance.Money `json:"estimatedCost"`
	EstimatedProfit     finance.Money `json:"estimatedProfit"`
	ExpensesTotal       finance.Money `json:"expensesTotal"`
	NetResult           finance.Money `json:"netResult"`
	PendingDeliveries   int64         `json:"pendingDeliveries"`
	OrdersTotal         finance.Money `json:"ordersTotal"`
	DeliveryCostTotal   finance.Money `json:"deliveryCostTotal"`
	DeliveryChargeTotal finance.Money `json:"deliveryChargeTotal"`
	PendingReceivables  finance.Money `json:"pendingReceivables"`
}

type dailySummariesResponse struct {
	Items []dailySummaryDTO `json:"items"`
}

func (s *Server) listDailySummaries(w http.ResponseWriter, r *http.Request) {
	limit, err := queryIntRange(r.URL.Query(), "limit", 14, 1, 60)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var resp dailySummariesResponse
	err = s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		rows, err := tx.Query(r.Context(), `select id::text, summary_date::text, sales_total::text, cash_total::text,
			  transfer_total::text, card_total::text, other_total::text, pieces_sold, damaged_pieces,
			  estimated_cost::text, estimated_profit::text, expenses_total::text, net_result::text, pending_deliveries,
			  orders_total::text, delivery_cost_total::text, delivery_charge_total::text, pending_receivables::text
			from public.daily_summaries where owner_id = (select auth.uid())
			order by summary_date desc limit $1`, limit)
		if err != nil {
			return err
		}
		resp.Items, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (d dailySummaryDTO, err error) {
			err = row.Scan(&d.ID, &d.Date, money(&d.SalesTotal), money(&d.CashTotal), money(&d.TransferTotal),
				money(&d.CardTotal), money(&d.OtherTotal), &d.PiecesSold, &d.DamagedPieces, money(&d.EstimatedCost),
				money(&d.EstimatedProfit), money(&d.ExpensesTotal), money(&d.NetResult), &d.PendingDeliveries,
				money(&d.OrdersTotal), money(&d.DeliveryCostTotal), money(&d.DeliveryChargeTotal), money(&d.PendingReceivables))
			return d, err
		})
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// ---- productos dañados ----

type damagedProductDTO struct {
	ID         string    `json:"id"`
	IsArchived bool      `json:"isArchived"`
	BaleCode   string    `json:"baleCode"`
	Category   string    `json:"category"`
	Quantity   int64     `json:"quantity"`
	Reason     string    `json:"reason"`
	ReportedAt time.Time `json:"reportedAt"`
}

type damagedProductsPage struct {
	Items         []damagedProductDTO `json:"items"`
	NextCursor    *string             `json:"nextCursor"`
	TotalQuantity int64               `json:"totalQuantity"`
}

func (s *Server) listDamagedProducts(w http.ResponseWriter, r *http.Request) {
	archived, err := queryBool(r, "archived")
	if err != nil {
		writeParamError(w, err)
		return
	}
	page, err := readPage(r, "damaged-products", boolFilterKey(archived), cursorTime, cursorUUID)
	if err != nil {
		writeParamError(w, err)
		return
	}
	const from = ` from public.damaged_products d
		join public.bale_inventory bi on bi.id = d.bale_inventory_id
		join public.bales b on b.id = bi.bale_id
		join public.categories c on c.id = bi.category_id
		where d.owner_id = (select auth.uid())`
	filter := ""
	if archived != nil {
		filter = " and b.archived_at is null"
		if *archived {
			filter = " and b.archived_at is not null"
		}
	}
	var resp damagedProductsPage
	err = s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		if err := tx.QueryRow(r.Context(), `select coalesce(sum(d.quantity), 0)`+from+filter).Scan(&resp.TotalQuantity); err != nil {
			return err
		}
		var args sqlArgs
		after := ""
		if page.After != nil {
			after = " and " + newestAfterSQL("d.reported_at", "d.id", page.After, &args)
		}
		rows, err := tx.Query(r.Context(), `select d.id::text, b.archived_at is not null, b.code, c.name, d.quantity, d.reason, d.reported_at`+
			from+filter+after+` order by d.reported_at desc, d.id asc limit `+args.add(page.Limit+1), args...)
		if err != nil {
			return err
		}
		resp.Items, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (d damagedProductDTO, err error) {
			err = row.Scan(&d.ID, &d.IsArchived, &d.BaleCode, &d.Category, &d.Quantity, &d.Reason, &d.ReportedAt)
			d.ReportedAt = d.ReportedAt.UTC()
			return d, err
		})
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	var hasMore bool
	if resp.Items, hasMore = trimPage(resp.Items, page.Limit); hasMore {
		last := resp.Items[len(resp.Items)-1]
		resp.NextCursor = page.next(true, cursorTimeKey(last.ReportedAt), last.ID)
	}
	writeJSON(w, http.StatusOK, resp)
}

// ---- historial ----

var historyEntityTypes = []string{"bale", "sale", "expense", "customer"}

type historyEntryDTO struct {
	ID          string `json:"id"`
	EntityType  string `json:"entityType"`
	EntityID    string `json:"entityId"`
	Action      string `json:"action"`
	Description string `json:"description"`
	// Los estados se entregan como los guardó la base, en snake_case.
	BeforeState json.RawMessage `json:"beforeState"`
	AfterState  json.RawMessage `json:"afterState"`
	CreatedAt   time.Time       `json:"createdAt"`
}

type historyPage struct {
	Items      []historyEntryDTO `json:"items"`
	NextCursor *string           `json:"nextCursor"`
}

func (s *Server) listHistory(w http.ResponseWriter, r *http.Request) {
	entityType := r.URL.Query().Get("entityType")
	if entityType != "" && !slices.Contains(historyEntityTypes, entityType) {
		writeParamError(w, badParam("entityType debe ser bale, sale, expense o customer."))
		return
	}
	page, err := readPage(r, "history", entityType, cursorTime, cursorUUID)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var resp historyPage
	err = s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		var args sqlArgs
		where := []string{"owner_id = (select auth.uid())"}
		if entityType != "" {
			where = append(where, "entity_type = "+args.add(entityType))
		}
		if page.After != nil {
			where = append(where, newestAfterSQL("created_at", "id", page.After, &args))
		}
		rows, err := tx.Query(r.Context(), `select id::text, entity_type, entity_id::text, action, description,
			  coalesce(before_state, 'null')::text, coalesce(after_state, 'null')::text, created_at
			from public.business_history where `+strings.Join(where, " and ")+`
			order by created_at desc, id asc limit `+args.add(page.Limit+1), args...)
		if err != nil {
			return err
		}
		resp.Items, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (h historyEntryDTO, err error) {
			var before, after string
			err = row.Scan(&h.ID, &h.EntityType, &h.EntityID, &h.Action, &h.Description, &before, &after, &h.CreatedAt)
			h.BeforeState, h.AfterState = json.RawMessage(before), json.RawMessage(after)
			h.CreatedAt = h.CreatedAt.UTC()
			return h, err
		})
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	var hasMore bool
	if resp.Items, hasMore = trimPage(resp.Items, page.Limit); hasMore {
		last := resp.Items[len(resp.Items)-1]
		resp.NextCursor = page.next(true, cursorTimeKey(last.CreatedAt), last.ID)
	}
	writeJSON(w, http.StatusOK, resp)
}
