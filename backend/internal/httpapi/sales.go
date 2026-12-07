package httpapi

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// ---- lectura de dinero ----

// moneyScanner lee un numeric enviado como texto (::text en la consulta) sin
// pasar por float64. NULL equivale a cero, como asNumber() en el cliente.
type moneyScanner struct{ dst *finance.Money }

func money(dst *finance.Money) moneyScanner { return moneyScanner{dst} }

func (m moneyScanner) Scan(src any) error {
	switch v := src.(type) {
	case nil:
		*m.dst = finance.Zero
		return nil
	case string:
		parsed, err := finance.NewMoney(v)
		if err != nil {
			return err
		}
		*m.dst = parsed
		return nil
	case []byte:
		return m.Scan(string(v))
	}
	return fmt.Errorf("monto con tipo inesperado %T", src)
}

// jsonMoney es un monto dentro de un json_agg; la consulta lo envía como texto.
type jsonMoney struct{ finance.Money }

func (j *jsonMoney) UnmarshalJSON(b []byte) error {
	if string(b) == "null" {
		j.Money = finance.Zero
		return nil
	}
	return j.Money.UnmarshalJSON(b)
}

// ---- forma de la respuesta ----

type saleItemDTO struct {
	ID                   string        `json:"id"`
	CategoryID           string        `json:"categoryId"`
	CategoryName         string        `json:"categoryName"`
	BaleInventoryID      *string       `json:"baleInventoryId"`
	BaleID               *string       `json:"baleId"`
	BaleIsArchived       bool          `json:"baleIsArchived"`
	BaleCode             string        `json:"baleCode"`
	Quantity             int64         `json:"quantity"`
	UnitPrice            finance.Money `json:"unitPrice"`
	ReferenceUnitCost    finance.Money `json:"referenceUnitCost"`
	RecommendedUnitPrice finance.Money `json:"recommendedUnitPrice"`
}

type paymentDTO struct {
	ID     string        `json:"id"`
	Amount finance.Money `json:"amount"`
	Method string        `json:"method"`
	PaidAt time.Time     `json:"paidAt"`
}

// saleDTO es el esquema Sale de openapi.yaml; replica mapSale de
// PacaDataContext.jsx.
type saleDTO struct {
	ID                       string        `json:"id"`
	CustomerID               *string       `json:"customerId"`
	CustomerName             string        `json:"customerName"`
	IsArchived               bool          `json:"isArchived"`
	HasArchivedInventory     bool          `json:"hasArchivedInventory"`
	Pieces                   int64         `json:"pieces"`
	Total                    finance.Money `json:"total"`
	MerchandiseTotal         finance.Money `json:"merchandiseTotal"`
	DeliveryCost             finance.Money `json:"deliveryCost"`
	DeliveryCharge           finance.Money `json:"deliveryCharge"`
	FulfillmentMethod        string        `json:"fulfillmentMethod"`
	EstimatedMerchandiseCost finance.Money `json:"estimatedMerchandiseCost"`
	EstimatedProfit          finance.Money `json:"estimatedProfit"`
	SoldAt                   time.Time     `json:"soldAt"`
	CreatedAt                time.Time     `json:"createdAt"`
	Notes                    string        `json:"notes"`
	DeliveryStatus           string        `json:"deliveryStatus"`
	PaymentStatus            string        `json:"paymentStatus"`
	PaymentMethod            string        `json:"paymentMethod"`
	PaidAmount               finance.Money `json:"paidAmount"`
	Balance                  finance.Money `json:"balance"`
	FirstPaymentAmount       finance.Money `json:"firstPaymentAmount"`
	FirstPaymentMethod       *string       `json:"firstPaymentMethod"`
	FirstPaymentAt           *time.Time    `json:"firstPaymentAt"`
	SecondPaymentAmount      finance.Money `json:"secondPaymentAmount"`
	SecondPaymentMethod      *string       `json:"secondPaymentMethod"`
	SecondPaymentAt          *time.Time    `json:"secondPaymentAt"`
	AdditionalPayments       []paymentDTO  `json:"additionalPayments"`
	LastPaymentAt            time.Time     `json:"lastPaymentAt"`
	BaleCodes                []string      `json:"baleCodes"`
	Items                    []saleItemDTO `json:"items"`
}

type salesPage struct {
	Items      []saleDTO `json:"items"`
	NextCursor *string   `json:"nextCursor"`
}

// ---- consultas ----

// saleQuery describe qué ventas cargar. Sirve para la lista, el detalle y
// para quien necesite ventas con la misma forma (por ejemplo, el dashboard
// con BaleID y Limit 5).
type saleQuery struct {
	ID         string
	BaleID     string
	CustomerID string
	Archived   *bool
	// After son las claves (soldAt, id) de la última venta ya entregada.
	After []string
	// Limit 0 significa sin límite.
	Limit int
}

// saleArchivedSQL replica isArchived: hay artículos y todos son de compras
// archivadas. Un artículo sin asignación cuenta como no archivado.
const saleArchivedSQL = `coalesce((
	select bool_and(b.archived_at is not null)
	from public.sale_items si
	left join public.sale_item_allocations a on a.sale_item_id = si.id
	left join public.bale_inventory bi on bi.id = a.bale_inventory_id
	left join public.bales b on b.id = bi.bale_id
	where si.sale_id = s.id), false)`

// loadSales carga ventas con sus artículos y pagos en una sola consulta
// (json_agg), ordenadas por soldAt desc, id asc.
func loadSales(ctx context.Context, tx pgx.Tx, q saleQuery) ([]saleDTO, error) {
	var args sqlArgs
	where := []string{"s.owner_id = (select auth.uid())"}
	if q.ID != "" {
		where = append(where, "s.id = "+args.add(q.ID)+"::uuid")
	}
	if q.CustomerID != "" {
		where = append(where, "s.customer_id = "+args.add(q.CustomerID)+"::uuid")
	}
	if q.BaleID != "" {
		where = append(where, `exists (
			select 1 from public.sale_items si
			join public.sale_item_allocations a on a.sale_item_id = si.id
			join public.bale_inventory bi on bi.id = a.bale_inventory_id
			where si.sale_id = s.id and bi.bale_id = `+args.add(q.BaleID)+`::uuid)`)
	}
	if q.Archived != nil {
		cond := saleArchivedSQL
		if !*q.Archived {
			cond = "not " + cond
		}
		where = append(where, cond)
	}
	if q.After != nil {
		at, id := args.add(q.After[0]), args.add(q.After[1])
		where = append(where, fmt.Sprintf("(s.sold_at < %s::timestamptz or (s.sold_at = %s::timestamptz and s.id > %s::uuid))", at, at, id))
	}
	limit := ""
	if q.Limit > 0 {
		limit = "limit " + args.add(q.Limit)
	}
	sql := `
		select s.id::text, s.customer_id::text, c.name, s.sold_at, s.created_at, coalesce(s.notes, ''),
		  s.total::text, s.merchandise_total::text, s.delivery_cost::text, s.delivery_charge::text,
		  s.fulfillment_method, s.estimated_merchandise_cost::text,
		  s.delivery_status, s.payment_status, s.payment_method, s.paid_amount::text,
		  s.first_payment_amount::text, s.first_payment_method, s.first_payment_at,
		  s.second_payment_amount::text, s.second_payment_method, s.second_payment_at,
		  s.last_additional_payment_at,
		  coalesce((
		    select json_agg(json_build_object(
		      'saleItemId', si.id, 'categoryId', si.category_id, 'categoryName', cat.name,
		      'itemQuantity', si.quantity, 'allocationQuantity', a.quantity,
		      'unitPrice', si.unit_price::text, 'referenceUnitCost', si.reference_unit_cost::text,
		      'recommendedUnitPrice', si.recommended_unit_price::text,
		      'inventoryId', bi.id, 'baleId', b.id, 'baleCode', b.code,
		      'baleArchived', b.archived_at is not null)
		      order by si.created_at, si.id, a.created_at, a.id)
		    from public.sale_items si
		    left join public.categories cat on cat.id = si.category_id
		    left join public.sale_item_allocations a on a.sale_item_id = si.id
		    left join public.bale_inventory bi on bi.id = a.bale_inventory_id
		    left join public.bales b on b.id = bi.bale_id
		    where si.sale_id = s.id), '[]'),
		  coalesce((
		    select json_agg(json_build_object('id', p.id, 'amount', p.amount::text, 'method', p.method, 'paidAt', p.paid_at)
		      order by p.paid_at, p.id)
		    from public.sale_additional_payments p
		    where p.sale_id = s.id), '[]')
		from public.sales s
		left join public.customers c on c.id = s.customer_id
		where ` + strings.Join(where, " and ") + `
		order by s.sold_at desc, s.id asc ` + limit
	rows, err := tx.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	sales := []saleDTO{}
	for rows.Next() {
		var (
			s                       saleDTO
			customerName            *string
			deliveryStatus          string
			paymentStatus           string
			lastAdditional          *time.Time
			itemsJSON, paymentsJSON []byte
		)
		if err := rows.Scan(&s.ID, &s.CustomerID, &customerName, &s.SoldAt, &s.CreatedAt, &s.Notes,
			money(&s.Total), money(&s.MerchandiseTotal), money(&s.DeliveryCost), money(&s.DeliveryCharge),
			&s.FulfillmentMethod, money(&s.EstimatedMerchandiseCost),
			&deliveryStatus, &paymentStatus, &s.PaymentMethod, money(&s.PaidAmount),
			money(&s.FirstPaymentAmount), &s.FirstPaymentMethod, &s.FirstPaymentAt,
			money(&s.SecondPaymentAmount), &s.SecondPaymentMethod, &s.SecondPaymentAt,
			&lastAdditional, &itemsJSON, &paymentsJSON); err != nil {
			return nil, err
		}
		if err := finishSale(&s, customerName, deliveryStatus, paymentStatus, lastAdditional, itemsJSON, paymentsJSON); err != nil {
			return nil, err
		}
		sales = append(sales, s)
	}
	return sales, rows.Err()
}

type saleItemRow struct {
	SaleItemID           string    `json:"saleItemId"`
	CategoryID           string    `json:"categoryId"`
	CategoryName         *string   `json:"categoryName"`
	ItemQuantity         int64     `json:"itemQuantity"`
	AllocationQuantity   *int64    `json:"allocationQuantity"`
	UnitPrice            jsonMoney `json:"unitPrice"`
	ReferenceUnitCost    jsonMoney `json:"referenceUnitCost"`
	RecommendedUnitPrice jsonMoney `json:"recommendedUnitPrice"`
	InventoryID          *string   `json:"inventoryId"`
	BaleID               *string   `json:"baleId"`
	BaleCode             *string   `json:"baleCode"`
	BaleArchived         bool      `json:"baleArchived"`
}

var (
	deliveryStatuses = []string{"to_prepare", "ready", "on_the_way", "delivered"}
	paymentStatuses  = []string{"pending", "partial", "paid"}
)

// finishSale completa los campos derivados igual que mapSale.
func finishSale(s *saleDTO, customerName *string, deliveryStatus, paymentStatus string, lastAdditional *time.Time, itemsJSON, paymentsJSON []byte) error {
	s.CustomerName = "Venta de mostrador"
	if customerName != nil {
		s.CustomerName = *customerName
	}
	s.DeliveryStatus = "to_prepare"
	if slices.Contains(deliveryStatuses, deliveryStatus) {
		s.DeliveryStatus = deliveryStatus
	}
	s.PaymentStatus = "paid"
	if slices.Contains(paymentStatuses, paymentStatus) {
		s.PaymentStatus = paymentStatus
	}
	if s.FulfillmentMethod != "pickup" && s.FulfillmentMethod != "delivery" {
		s.FulfillmentMethod = "pickup"
		if s.DeliveryCost.IsPositive() {
			s.FulfillmentMethod = "delivery"
		}
	}
	s.EstimatedProfit = s.Total.Sub(s.EstimatedMerchandiseCost).Sub(s.DeliveryCost)
	s.Balance = finance.MaxMoney(finance.Zero, s.Total.Sub(s.PaidAmount))
	// lastPaymentAt usa las columnas originales, antes de los valores de respaldo.
	s.LastPaymentAt = s.SoldAt
	for _, t := range []*time.Time{lastAdditional, s.SecondPaymentAt, s.FirstPaymentAt} {
		if t != nil {
			s.LastPaymentAt = *t
			break
		}
	}
	// Ventas antiguas sin columnas de primer pago: el cliente usa el pago total.
	if s.FirstPaymentMethod == nil && s.PaidAmount.IsPositive() {
		m := s.PaymentMethod
		s.FirstPaymentMethod = &m
	}
	if s.FirstPaymentAt == nil && s.PaidAmount.IsPositive() {
		t := s.SoldAt
		s.FirstPaymentAt = &t
	}
	s.SoldAt, s.CreatedAt, s.LastPaymentAt = s.SoldAt.UTC(), s.CreatedAt.UTC(), s.LastPaymentAt.UTC()
	s.FirstPaymentAt, s.SecondPaymentAt = utcTime(s.FirstPaymentAt), utcTime(s.SecondPaymentAt)

	if err := json.Unmarshal(paymentsJSON, &s.AdditionalPayments); err != nil {
		return err
	}
	for i := range s.AdditionalPayments {
		s.AdditionalPayments[i].PaidAt = s.AdditionalPayments[i].PaidAt.UTC()
	}

	var rows []saleItemRow
	if err := json.Unmarshal(itemsJSON, &rows); err != nil {
		return err
	}
	s.Items = make([]saleItemDTO, 0, len(rows))
	s.BaleCodes = []string{}
	counted := map[string]bool{}
	for _, row := range rows {
		if !counted[row.SaleItemID] {
			counted[row.SaleItemID] = true
			s.Pieces += row.ItemQuantity
		}
		item := saleItemDTO{
			ID:                   row.SaleItemID,
			CategoryID:           row.CategoryID,
			CategoryName:         "Sin categoría",
			BaleCode:             "Compra",
			Quantity:             row.ItemQuantity,
			UnitPrice:            row.UnitPrice.Money,
			ReferenceUnitCost:    row.ReferenceUnitCost.Money,
			RecommendedUnitPrice: row.RecommendedUnitPrice.Money,
		}
		if row.CategoryName != nil {
			item.CategoryName = *row.CategoryName
		}
		if row.AllocationQuantity != nil {
			item.ID = row.SaleItemID + ":"
			if row.InventoryID != nil {
				item.ID += *row.InventoryID
			}
			item.Quantity = *row.AllocationQuantity
			item.BaleInventoryID, item.BaleID = row.InventoryID, row.BaleID
			item.BaleIsArchived = row.BaleArchived
			if row.BaleCode != nil {
				item.BaleCode = *row.BaleCode
				if !slices.Contains(s.BaleCodes, *row.BaleCode) {
					s.BaleCodes = append(s.BaleCodes, *row.BaleCode)
				}
			}
		}
		s.Items = append(s.Items, item)
	}
	// Por categoría y precio; el orden de la base desempata (orden estable).
	slices.SortStableFunc(s.Items, func(a, b saleItemDTO) int {
		return cmp.Or(compareSpanish(a.CategoryName, b.CategoryName), a.UnitPrice.Cmp(b.UnitPrice))
	})
	s.HasArchivedInventory = slices.ContainsFunc(s.Items, func(i saleItemDTO) bool { return i.BaleIsArchived })
	s.IsArchived = len(s.Items) > 0 && !slices.ContainsFunc(s.Items, func(i saleItemDTO) bool { return !i.BaleIsArchived })
	return nil
}

// compareSpanish aproxima localeCompare(..., 'es'): ignora mayúsculas y
// tildes, y deja la ñ después de la n. Si empatan, compara el texto original.
func compareSpanish(a, b string) int {
	return cmp.Or(cmp.Compare(spanishKey(a), spanishKey(b)), cmp.Compare(a, b))
}

var spanishFold = strings.NewReplacer(
	"á", "a", "é", "e", "í", "i", "ó", "o", "ú", "u", "ü", "u",
	"Á", "a", "É", "e", "Í", "i", "Ó", "o", "Ú", "u", "Ü", "u",
	"ñ", "n~", "Ñ", "n~",
)

func spanishKey(s string) string { return strings.ToLower(spanishFold.Replace(s)) }

// ---- handlers ----

func (s *Server) listSales(w http.ResponseWriter, r *http.Request) {
	baleID, err := queryUUID(r, "baleId")
	if err != nil {
		writeParamError(w, err)
		return
	}
	customerID, err := queryUUID(r, "customerId")
	if err != nil {
		writeParamError(w, err)
		return
	}
	archived, err := queryBool(r, "archived")
	if err != nil {
		writeParamError(w, err)
		return
	}
	filters := "baleId=" + baleID + "&customerId=" + customerID + "&archived=" + boolFilterKey(archived)
	page, err := readPage(r, "sales", filters, cursorTime, cursorUUID)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var sales []saleDTO
	err = s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		sales, err = loadSales(r.Context(), tx, saleQuery{
			BaleID: baleID, CustomerID: customerID, Archived: archived,
			After: page.After, Limit: page.Limit + 1,
		})
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	sales, more := trimPage(sales, page.Limit)
	resp := salesPage{Items: sales}
	if more {
		last := sales[len(sales)-1]
		resp.NextCursor = page.next(true, cursorTimeKey(last.SoldAt), last.ID)
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) getSale(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var sales []saleDTO
	err = s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		sales, err = loadSales(r.Context(), tx, saleQuery{ID: id, Limit: 1})
		if err == nil && len(sales) == 0 {
			return pgx.ErrNoRows
		}
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, sales[0])
}
