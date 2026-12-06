package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// ---- forma de la respuesta ----

// purchaseDTO es el esquema Purchase; replica mapBale de PacaDataContext.jsx.
type purchaseDTO struct {
	ID                   string        `json:"id"`
	Code                 string        `json:"code"`
	PurchaseDate         string        `json:"purchaseDate"`
	CreatedAt            time.Time     `json:"createdAt"`
	ArchivedAt           *time.Time    `json:"archivedAt"`
	ArchivedReason       string        `json:"archivedReason"`
	IsArchived           bool          `json:"isArchived"`
	PurchaseCost         finance.Money `json:"purchaseCost"`
	AcquisitionTransport finance.Money `json:"acquisitionTransport"`
	OtherExpenses        finance.Money `json:"otherExpenses"`
	Notes                string        `json:"notes"`
	ReceivedPieces       int64         `json:"receivedPieces"`
	SoldPieces           int64         `json:"soldPieces"`
	DamagedPieces        int64         `json:"damagedPieces"`
	AvailablePieces      int64         `json:"availablePieces"`
	CurrentRevenue       finance.Money `json:"currentRevenue"`
	CollectedAmount      finance.Money `json:"collectedAmount"`
	TargetProfitAmount   finance.Money `json:"targetProfitAmount"`
	EstimatedUnitCost    finance.Money `json:"estimatedUnitCost"`
	BaseRecommendedPrice finance.Money `json:"baseRecommendedPrice"`
	Status               string        `json:"status"`
}

// purchaseFinancials es el esquema PurchaseFinancials (calculateBaleFinancials).
type purchaseFinancials struct {
	Investment           finance.Money `json:"investment"`
	OperatingExpenses    finance.Money `json:"operatingExpenses"`
	Revenue              finance.Money `json:"revenue"`
	Collected            finance.Money `json:"collected"`
	Pending              finance.Money `json:"pending"`
	Target               finance.Money `json:"target"`
	InvestmentRemaining  finance.Money `json:"investmentRemaining"`
	TargetRemaining      finance.Money `json:"targetRemaining"`
	CashResult           finance.Money `json:"cashResult"`
	Result               finance.Money `json:"result"`
	ProjectedProfit      finance.Money `json:"projectedProfit"`
	RequiredAveragePrice finance.Money `json:"requiredAveragePrice"`
}

// purchaseWithFinancials es el esquema PurchaseWithFinancials.
type purchaseWithFinancials struct {
	purchaseDTO
	Financials purchaseFinancials `json:"financials"`
}

type otherExpenseItemDTO struct {
	ID        string        `json:"id"`
	BaleID    string        `json:"baleId"`
	Concept   string        `json:"concept"`
	Amount    finance.Money `json:"amount"`
	SortOrder int64         `json:"sortOrder"`
	CreatedAt time.Time     `json:"createdAt"`
}

// purchaseDetail es el esquema PurchaseDetail.
type purchaseDetail struct {
	purchaseWithFinancials
	Inventory         []baleInventoryDTO    `json:"inventory"`
	OtherExpenseItems []otherExpenseItemDTO `json:"otherExpenseItems"`
}

// baleInventoryDTO es el esquema BaleInventory, leído de bale_inventory_pricing
// sin recalcular precios.
type baleInventoryDTO struct {
	ID                     string        `json:"id"`
	BaleID                 string        `json:"baleId"`
	IsActive               bool          `json:"isActive"`
	BaleCode               string        `json:"baleCode"`
	CategoryID             string        `json:"categoryId"`
	CategoryName           string        `json:"categoryName"`
	ReceivedPieces         int64         `json:"receivedPieces"`
	SoldPieces             int64         `json:"soldPieces"`
	DamagedPieces          int64         `json:"damagedPieces"`
	AvailablePieces        int64         `json:"availablePieces"`
	PriceLevel             string        `json:"priceLevel"`
	CustomRecommendedPrice finance.Money `json:"customRecommendedPrice"`
	TargetProfitAmount     finance.Money `json:"targetProfitAmount"`
	EstimatedUnitCost      finance.Money `json:"estimatedUnitCost"`
	BaseRecommendedPrice   finance.Money `json:"baseRecommendedPrice"`
	RecommendedUnitPrice   finance.Money `json:"recommendedUnitPrice"`
}

type purchaseCounts struct {
	Active   int64 `json:"active"`
	Archived int64 `json:"archived"`
}

type purchasesPage struct {
	Items      []purchaseDTO  `json:"items"`
	NextCursor *string        `json:"nextCursor"`
	Counts     purchaseCounts `json:"counts"`
}

// ---- consultas ----

type purchaseQuery struct {
	IDs      []string
	Archived *bool
	// After son las claves (purchaseDate, id) de la última compra entregada.
	After []string
	Limit int
}

// loadPurchases lee bale_summary con currentRevenue y collectedAmount
// calculados en la base para no traer todas las ventas. Orden purchaseDate
// desc, id asc.
//
// collectedAmount replica allocateBaleCollections: cada asignación aporta
// cantidad * precio * limitar(pagado / total, 0, 1). Se multiplica antes de
// dividir y con 30 decimales para que el redondeo final (a 2) sea el único.
func loadPurchases(ctx context.Context, tx pgx.Tx, q purchaseQuery) ([]purchaseDTO, error) {
	var args sqlArgs
	where := []string{"b.owner_id = (select auth.uid())"}
	if q.IDs != nil {
		where = append(where, "b.id = any("+args.add(q.IDs)+"::uuid[])")
	}
	if q.Archived != nil {
		if *q.Archived {
			where = append(where, "b.archived_at is not null")
		} else {
			where = append(where, "b.archived_at is null")
		}
	}
	if q.After != nil {
		d, id := args.add(q.After[0]), args.add(q.After[1])
		where = append(where, fmt.Sprintf("(b.purchase_date < %s::date or (b.purchase_date = %s::date and b.id > %s::uuid))", d, d, id))
	}
	limit := ""
	if q.Limit > 0 {
		limit = "limit " + args.add(q.Limit)
	}
	rows, err := tx.Query(ctx, `
		select b.id::text, coalesce(b.code, ''), b.purchase_date::text, b.created_at, b.archived_at,
		  coalesce(b.archived_reason, ''), b.purchase_cost::text, b.transport_cost::text, b.other_expenses::text,
		  coalesce(b.notes, ''), coalesce(b.received_pieces, 0), coalesce(b.sold_pieces, 0),
		  coalesce(b.damaged_pieces, 0), coalesce(b.available_pieces, 0), b.target_profit_amount::text,
		  rev.revenue::text, rev.collected::text
		from public.bale_summary b
		cross join lateral (
		  select coalesce(sum(a.quantity * si.unit_price), 0) as revenue,
		    coalesce(sum(case
		      when s.total <= 0 or s.paid_amount <= 0 then 0
		      when s.paid_amount >= s.total then a.quantity * si.unit_price
		      else round(a.quantity * si.unit_price * s.paid_amount, 30) / s.total
		    end), 0) as collected
		  from public.bale_inventory bi
		  join public.sale_item_allocations a on a.bale_inventory_id = bi.id
		  join public.sale_items si on si.id = a.sale_item_id
		  join public.sales s on s.id = si.sale_id
		  where bi.bale_id = b.id
		) rev
		where `+strings.Join(where, " and ")+`
		order by b.purchase_date desc, b.id asc `+limit, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []purchaseDTO{}
	for rows.Next() {
		var p purchaseDTO
		if err := rows.Scan(&p.ID, &p.Code, &p.PurchaseDate, &p.CreatedAt, &p.ArchivedAt,
			&p.ArchivedReason, money(&p.PurchaseCost), money(&p.AcquisitionTransport), money(&p.OtherExpenses),
			&p.Notes, &p.ReceivedPieces, &p.SoldPieces,
			&p.DamagedPieces, &p.AvailablePieces, money(&p.TargetProfitAmount),
			money(&p.CurrentRevenue), money(&p.CollectedAmount)); err != nil {
			return nil, err
		}
		finishPurchase(&p)
		out = append(out, p)
	}
	return out, rows.Err()
}

// finishPurchase completa los campos derivados igual que mapBale.
func finishPurchase(p *purchaseDTO) {
	p.CreatedAt = p.CreatedAt.UTC()
	p.ArchivedAt = utcTime(p.ArchivedAt)
	p.IsArchived = p.ArchivedAt != nil
	sellable := max(0, p.ReceivedPieces-p.DamagedPieces)
	if sellable > 0 {
		investment := p.PurchaseCost.Add(p.AcquisitionTransport).Add(p.OtherExpenses)
		pieces := finance.MoneyFromInt(sellable)
		p.EstimatedUnitCost = investment.Div(pieces)
		// calculateBaseRecommendedPrice: techo((costo + ganancia / vendibles) / 5) * 5,
		// que es lo mismo que techo((inversión + ganancia) / (vendibles * 5)) * 5.
		profit := finance.MaxMoney(finance.Zero, p.TargetProfitAmount)
		steps := investment.Add(profit).Div(pieces.MulInt(5)).Decimal().Ceil()
		p.BaseRecommendedPrice = finance.MoneyFromDecimal(steps).MulInt(5)
	}
	switch {
	case p.IsArchived:
		p.Status = "En archivo"
	case p.AvailablePieces > 0:
		p.Status = "En venta"
	case p.SoldPieces > 0:
		p.Status = "Sin existencias"
	default:
		p.Status = "Sin inventario vendible"
	}
}

// loadBaleInventory lee bale_inventory_pricing con el filtro dado (sin WHERE).
func loadBaleInventory(ctx context.Context, tx pgx.Tx, where string, args ...any) ([]baleInventoryDTO, error) {
	rows, err := tx.Query(ctx, `
		select p.id::text, p.bale_id::text, (p.is_active is distinct from false and p.bale_archived_at is null),
		  coalesce(p.bale_code, 'Compra'), p.category_id::text, coalesce(p.category_name, 'Categoría'),
		  coalesce(p.received_quantity, 0), coalesce(p.sold_quantity, 0), coalesce(p.damaged_quantity, 0),
		  coalesce(p.available_quantity, 0), p.price_level, p.custom_recommended_price::text,
		  p.target_profit_amount::text, p.estimated_unit_cost::text, p.base_recommended_price::text,
		  p.recommended_unit_price::text
		from public.bale_inventory_pricing p
		where `+where+`
		order by p.bale_code, p.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []baleInventoryDTO{}
	for rows.Next() {
		var i baleInventoryDTO
		if err := rows.Scan(&i.ID, &i.BaleID, &i.IsActive, &i.BaleCode, &i.CategoryID, &i.CategoryName,
			&i.ReceivedPieces, &i.SoldPieces, &i.DamagedPieces, &i.AvailablePieces, &i.PriceLevel,
			money(&i.CustomRecommendedPrice), money(&i.TargetProfitAmount), money(&i.EstimatedUnitCost),
			money(&i.BaseRecommendedPrice), money(&i.RecommendedUnitPrice)); err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

// calculatePurchaseFinancials replica calculateBaleFinancials de
// src/utils/baleFinancials.js. inventory son los lotes de la compra (todos);
// operatingExpenses, la suma de gastos con ese baleId.
func calculatePurchaseFinancials(p purchaseDTO, inventory []baleInventoryDTO, operatingExpenses finance.Money) purchaseFinancials {
	f := purchaseFinancials{
		Investment:        p.PurchaseCost.Add(p.AcquisitionTransport).Add(p.OtherExpenses),
		OperatingExpenses: operatingExpenses,
		Revenue:           p.CurrentRevenue,
		Collected:         p.CollectedAmount,
	}
	cost := f.Investment.Add(f.OperatingExpenses)
	f.Pending = finance.MaxMoney(finance.Zero, f.Revenue.Sub(f.Collected))
	f.Target = cost.Add(p.TargetProfitAmount)
	f.InvestmentRemaining = finance.MaxMoney(finance.Zero, f.Investment.Sub(f.Collected))
	f.TargetRemaining = finance.MaxMoney(finance.Zero, f.Target.Sub(f.Revenue))
	f.CashResult = f.Collected.Sub(cost)
	f.Result = f.Revenue.Sub(cost)
	remaining := finance.Zero
	for _, line := range inventory {
		if line.BaleID == p.ID {
			remaining = remaining.Add(line.RecommendedUnitPrice.MulInt(line.AvailablePieces))
		}
	}
	f.ProjectedProfit = f.Result.Add(remaining)
	if p.AvailablePieces > 0 {
		f.RequiredAveragePrice = f.TargetRemaining.Div(finance.MoneyFromInt(p.AvailablePieces))
	}
	return f
}

// loadPurchasesWithFinancials devuelve las compras pedidas con sus finanzas e
// inventario, con tres consultas en total (sin N+1). Úsese dentro de una
// transacción db.Snapshot para que las cifras sean coherentes.
func loadPurchasesWithFinancials(ctx context.Context, tx pgx.Tx, ids []string) ([]purchaseWithFinancials, map[string][]baleInventoryDTO, error) {
	purchases, err := loadPurchases(ctx, tx, purchaseQuery{IDs: ids})
	if err != nil {
		return nil, nil, err
	}
	inventory, err := loadBaleInventory(ctx, tx, "p.bale_id = any($1::uuid[])", ids)
	if err != nil {
		return nil, nil, err
	}
	byBale := map[string][]baleInventoryDTO{}
	for _, line := range inventory {
		byBale[line.BaleID] = append(byBale[line.BaleID], line)
	}
	expenses := map[string]finance.Money{}
	rows, err := tx.Query(ctx, `
		select bale_id::text, sum(amount)::text from public.expenses
		where owner_id = (select auth.uid()) and bale_id = any($1::uuid[])
		group by bale_id`, ids)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var id string
		var total finance.Money
		if err := rows.Scan(&id, money(&total)); err != nil {
			rows.Close()
			return nil, nil, err
		}
		expenses[id] = total
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	out := make([]purchaseWithFinancials, 0, len(purchases))
	for _, p := range purchases {
		out = append(out, purchaseWithFinancials{
			purchaseDTO: p,
			Financials:  calculatePurchaseFinancials(p, byBale[p.ID], expenses[p.ID]),
		})
	}
	return out, byBale, nil
}

// ---- handlers ----

func (s *Server) listPurchases(w http.ResponseWriter, r *http.Request) {
	archived, err := queryBool(r, "archived")
	if err != nil {
		writeParamError(w, err)
		return
	}
	page, err := readPage(r, "purchases", "archived="+boolFilterKey(archived), cursorDate, cursorUUID)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var resp purchasesPage
	err = s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		items, err := loadPurchases(r.Context(), tx, purchaseQuery{Archived: archived, After: page.After, Limit: page.Limit + 1})
		if err != nil {
			return err
		}
		resp.Items = items
		return tx.QueryRow(r.Context(), `
			select count(*) filter (where archived_at is null), count(*) filter (where archived_at is not null)
			from public.bales where owner_id = (select auth.uid())`).Scan(&resp.Counts.Active, &resp.Counts.Archived)
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	items, more := trimPage(resp.Items, page.Limit)
	resp.Items = items
	if more {
		last := items[len(items)-1]
		resp.NextCursor = page.next(true, last.PurchaseDate, last.ID)
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) getPurchase(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var detail purchaseDetail
	err = s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		purchases, inventory, err := loadPurchasesWithFinancials(r.Context(), tx, []string{id})
		if err != nil {
			return err
		}
		if len(purchases) == 0 {
			return pgx.ErrNoRows
		}
		detail.purchaseWithFinancials = purchases[0]
		detail.Inventory = inventory[id]
		if detail.Inventory == nil {
			detail.Inventory = []baleInventoryDTO{}
		}
		rows, err := tx.Query(r.Context(), `
			select id::text, bale_id::text, concept, amount::text, sort_order, created_at
			from public.bale_other_expense_items
			where owner_id = (select auth.uid()) and bale_id = $1::uuid
			order by sort_order, id`, id)
		if err != nil {
			return err
		}
		defer rows.Close()
		detail.OtherExpenseItems = []otherExpenseItemDTO{}
		for rows.Next() {
			var e otherExpenseItemDTO
			if err := rows.Scan(&e.ID, &e.BaleID, &e.Concept, money(&e.Amount), &e.SortOrder, &e.CreatedAt); err != nil {
				return err
			}
			e.CreatedAt = e.CreatedAt.UTC()
			detail.OtherExpenseItems = append(detail.OtherExpenseItems, e)
		}
		return rows.Err()
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}
