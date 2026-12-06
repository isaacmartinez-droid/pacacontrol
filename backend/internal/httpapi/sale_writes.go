package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// ---- cuerpos de entrada (openapi.yaml) ----

// salePriceLineInput es PriceLineInput. Los punteros distinguen "no enviado".
type salePriceLineInput struct {
	Quantity  *int64  `json:"quantity"`
	UnitPrice *string `json:"unitPrice"`
}

// saleItemInput es SaleItemInput.
type saleItemInput struct {
	CategoryID      *string              `json:"categoryId"`
	BaleInventoryID *string              `json:"baleInventoryId"`
	PriceLines      []salePriceLineInput `json:"priceLines"`
}

// saleOrderInput reúne los campos comunes de SaleCreate y SaleReplace.
type saleOrderInput struct {
	Items             []saleItemInput `json:"items"`
	CustomerID        *string         `json:"customerId"`
	NewCustomer       *customerInput  `json:"newCustomer"`
	FulfillmentMethod *string         `json:"fulfillmentMethod"`
	DeliveryCost      *string         `json:"deliveryCost"`
	DeliveryCharge    *string         `json:"deliveryCharge"`
	Notes             *string         `json:"notes"`
}

// saleCreateInput es SaleCreate.
type saleCreateInput struct {
	saleOrderInput
	PaymentStatus *string `json:"paymentStatus"`
	PaymentMethod *string `json:"paymentMethod"`
	PaidAmount    *string `json:"paidAmount"`
}

// salePaymentInput es SalePaymentCreate.
type salePaymentInput struct {
	Amount *string `json:"amount"`
	Method *string `json:"method"`
}

// saleDeliveryStatusInput es DeliveryStatusUpdate.
type saleDeliveryStatusInput struct {
	DeliveryStatus *string `json:"deliveryStatus"`
}

// ---- argumentos para las funciones SQL ----

// saleSQLLine y saleSQLItem tienen la forma de p_items. unit_price es un
// número JSON escrito desde el decimal exacto, sin pasar por float64.
type saleSQLLine struct {
	Quantity  int64           `json:"quantity"`
	UnitPrice json.RawMessage `json:"unit_price"`
}

type saleSQLItem struct {
	CategoryID      string        `json:"category_id"`
	BaleInventoryID string        `json:"bale_inventory_id"`
	PriceLines      []saleSQLLine `json:"price_lines"`
}

// saleOrder es el pedido ya validado.
type saleOrder struct {
	items          []byte // jsonb de p_items
	customerID     *string
	newCustomer    *customerInput
	fulfillment    string
	deliveryCost   finance.Money
	deliveryCharge finance.Money
	notes          *string
}

var (
	saleFulfillmentMethods = []string{"pickup", "delivery"}
	salePaymentMethods     = []string{"cash", "transfer", "card", "other"}
	// saleMoneyPattern es MoneyInput: hasta 10 enteros y 2 decimales.
	saleMoneyPattern = regexp.MustCompile(`^\d{1,10}(\.\d{1,2})?$`)
)

// saleFieldError arma un error de validación con el texto y el estado del
// catálogo, para que coincida con el que daría la base.
func saleFieldError(code, field string) *apiError {
	status, message := http.StatusUnprocessableEntity, genericMessages[http.StatusUnprocessableEntity]
	if c, err := loadErrorCatalog(); err == nil {
		if info, ok := c.codes[code]; ok && info.Status != 0 {
			status = info.Status
		}
		message = c.message(code, status)
	}
	return &apiError{Status: status, Code: code, Message: message, Field: field}
}

// saleParseMoney valida un MoneyInput: más de dos decimales se rechaza, no se
// redondea.
func saleParseMoney(raw, field string) (finance.Money, error) {
	if !saleMoneyPattern.MatchString(raw) {
		return finance.Zero, saleFieldError("invalid_amount", field)
	}
	m, err := finance.NewMoney(raw)
	if err != nil {
		return finance.Zero, saleFieldError("invalid_amount", field)
	}
	return m, nil
}

// saleOptionalMoney lee un monto opcional; ausente vale cero.
func saleOptionalMoney(raw *string, field string) (finance.Money, error) {
	if raw == nil {
		return finance.Zero, nil
	}
	return saleParseMoney(*raw, field)
}

// saleNotes limpia las notas y aplica el límite de la tabla (1000).
func saleNotes(raw *string) (*string, error) {
	if raw == nil {
		return nil, nil
	}
	notes := strings.TrimSpace(*raw)
	if utf8.RuneCountInString(notes) > 1000 {
		return nil, saleFieldError("invalid_notes", "notes")
	}
	if notes == "" {
		return nil, nil
	}
	return &notes, nil
}

// validate revisa el pedido en Go antes de llamar a la base: varias funciones
// usan `not in (...)`, que deja pasar null, y así se puede indicar el campo.
func (in saleOrderInput) validate() (saleOrder, error) {
	var out saleOrder
	if in.CustomerID != nil && in.NewCustomer != nil {
		return out, saleFieldError("customer_conflict", "newCustomer")
	}
	if in.CustomerID != nil {
		if !isUUID(*in.CustomerID) {
			return out, saleFieldError("customer_not_found", "customerId")
		}
		id := strings.ToLower(*in.CustomerID)
		out.customerID = &id
	}
	if in.NewCustomer != nil {
		if _, _, _, verr := in.NewCustomer.normalize(); verr != nil {
			verr.Field = "newCustomer." + verr.Field
			return out, verr
		}
		out.newCustomer = in.NewCustomer
	}
	if len(in.Items) == 0 {
		return out, saleFieldError("items_required", "items")
	}
	items := make([]saleSQLItem, 0, len(in.Items))
	seen := map[string]bool{}
	for i, item := range in.Items {
		prefix := fmt.Sprintf("items[%d]", i)
		if item.CategoryID == nil || !isUUID(*item.CategoryID) {
			return out, saleFieldError("inventory_required", prefix+".categoryId")
		}
		if item.BaleInventoryID == nil || !isUUID(*item.BaleInventoryID) {
			return out, saleFieldError("inventory_required", prefix+".baleInventoryId")
		}
		inventoryID := strings.ToLower(*item.BaleInventoryID)
		if seen[inventoryID] {
			return out, saleFieldError("duplicate_item", prefix+".baleInventoryId")
		}
		seen[inventoryID] = true
		if len(item.PriceLines) == 0 {
			return out, saleFieldError("items_required", prefix+".priceLines")
		}
		lines := make([]saleSQLLine, 0, len(item.PriceLines))
		for j, line := range item.PriceLines {
			linePrefix := fmt.Sprintf("%s.priceLines[%d]", prefix, j)
			if line.Quantity == nil || *line.Quantity < 1 || *line.Quantity > math.MaxInt32 {
				return out, saleFieldError("invalid_price_line", linePrefix+".quantity")
			}
			if line.UnitPrice == nil {
				return out, saleFieldError("invalid_price_line", linePrefix+".unitPrice")
			}
			price, err := saleParseMoney(*line.UnitPrice, linePrefix+".unitPrice")
			if err != nil {
				return out, err
			}
			if !price.IsPositive() {
				return out, saleFieldError("invalid_price_line", linePrefix+".unitPrice")
			}
			lines = append(lines, saleSQLLine{Quantity: *line.Quantity, UnitPrice: json.RawMessage(price.Decimal().String())})
		}
		items = append(items, saleSQLItem{CategoryID: strings.ToLower(*item.CategoryID), BaleInventoryID: inventoryID, PriceLines: lines})
	}
	var err error
	if out.items, err = json.Marshal(items); err != nil {
		return out, err
	}

	if in.FulfillmentMethod == nil || !slices.Contains(saleFulfillmentMethods, *in.FulfillmentMethod) {
		return out, saleFieldError("invalid_fulfillment_method", "fulfillmentMethod")
	}
	out.fulfillment = *in.FulfillmentMethod
	if out.deliveryCost, err = saleOptionalMoney(in.DeliveryCost, "deliveryCost"); err != nil {
		return out, err
	}
	if out.deliveryCharge, err = saleOptionalMoney(in.DeliveryCharge, "deliveryCharge"); err != nil {
		return out, err
	}
	if out.fulfillment == "delivery" {
		if !out.hasCustomer() {
			return out, saleFieldError("customer_required", "customerId")
		}
		if !out.deliveryCost.IsPositive() {
			return out, saleFieldError("delivery_cost_required", "deliveryCost")
		}
	} else {
		if !out.deliveryCost.IsZero() {
			return out, saleFieldError("delivery_not_allowed", "deliveryCost")
		}
		if !out.deliveryCharge.IsZero() {
			return out, saleFieldError("delivery_not_allowed", "deliveryCharge")
		}
	}
	if out.notes, err = saleNotes(in.Notes); err != nil {
		return out, err
	}
	return out, nil
}

func (o saleOrder) hasCustomer() bool { return o.customerID != nil || o.newCustomer != nil }

// resolveCustomer crea el cliente nuevo, si viene, dentro de la transacción de
// la venta: si la venta falla, el cliente tampoco queda (hallazgo A2).
func (o saleOrder) resolveCustomer(ctx context.Context, tx pgx.Tx) (*string, error) {
	if o.newCustomer == nil {
		return o.customerID, nil
	}
	id, err := insertCustomer(ctx, tx, *o.newCustomer)
	if err != nil {
		return nil, err
	}
	return &id, nil
}

// saleMoneyArg pasa un monto exacto como texto para el parámetro numeric.
func saleMoneyArg(m finance.Money) string { return m.Decimal().String() }

// ---- respuesta ----

// saleAffected es el esquema Affected.
type saleAffected struct {
	Categories    []categoryDTO            `json:"categories"`
	BaleInventory []baleInventoryDTO       `json:"baleInventory"`
	Purchases     []purchaseWithFinancials `json:"purchases"`
	Customers     []customerDTO            `json:"customers"`
}

// saleWriteResult es el esquema SaleWriteResult.
type saleWriteResult struct {
	Sale     saleDTO      `json:"sale"`
	Affected saleAffected `json:"affected"`
}

// saleRefs son los registros relacionados con una venta.
type saleRefs struct {
	categories, inventory, purchases, customers map[string]bool
}

func newSaleRefs() saleRefs {
	return saleRefs{categories: map[string]bool{}, inventory: map[string]bool{}, purchases: map[string]bool{}, customers: map[string]bool{}}
}

// saleCollectRefs agrega a refs las categorías, lotes, compras y cliente de la
// venta tal como están ahora en la transacción. Devuelve false si la venta no
// existe o es de otro negocio.
func saleCollectRefs(ctx context.Context, tx pgx.Tx, saleID string, refs saleRefs) (bool, error) {
	rows, err := tx.Query(ctx, `
		select s.customer_id::text, si.category_id::text, a.bale_inventory_id::text, bi.bale_id::text
		from public.sales s
		left join public.sale_items si on si.sale_id = s.id
		left join public.sale_item_allocations a on a.sale_item_id = si.id
		left join public.bale_inventory bi on bi.id = a.bale_inventory_id
		where s.id = $1::uuid and s.owner_id = (select auth.uid())`, saleID)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	found := false
	add := func(set map[string]bool, v *string) {
		if v != nil {
			set[*v] = true
		}
	}
	for rows.Next() {
		found = true
		var customer, category, inventory, purchase *string
		if err := rows.Scan(&customer, &category, &inventory, &purchase); err != nil {
			return false, err
		}
		add(refs.customers, customer)
		add(refs.categories, category)
		add(refs.inventory, inventory)
		add(refs.purchases, purchase)
	}
	return found, rows.Err()
}

func saleSortedKeys(m map[string]bool) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return keys
}

// saleLoadAffected lee ya actualizados los registros indicados. Las listas
// vacías se envían como [] para que el cliente no tenga que distinguir null.
func saleLoadAffected(ctx context.Context, tx pgx.Tx, refs saleRefs) (saleAffected, error) {
	out := saleAffected{
		Categories: []categoryDTO{}, BaleInventory: []baleInventoryDTO{},
		Purchases: []purchaseWithFinancials{}, Customers: []customerDTO{},
	}
	var err error
	if ids := saleSortedKeys(refs.categories); len(ids) > 0 {
		if out.Categories, err = saleLoadCategories(ctx, tx, ids); err != nil {
			return out, err
		}
	}
	if ids := saleSortedKeys(refs.inventory); len(ids) > 0 {
		if out.BaleInventory, err = loadBaleInventory(ctx, tx, "p.id = any($1::uuid[])", ids); err != nil {
			return out, err
		}
	}
	// Sin ids, loadPurchases devolvería todas las compras.
	if ids := saleSortedKeys(refs.purchases); len(ids) > 0 {
		if out.Purchases, _, err = loadPurchasesWithFinancials(ctx, tx, ids); err != nil {
			return out, err
		}
	}
	if ids := saleSortedKeys(refs.customers); len(ids) > 0 {
		if out.Customers, err = customerLoadMany(ctx, tx, ids); err != nil {
			return out, err
		}
	}
	return out, nil
}

// saleLoadCategories lee las categorías con la misma forma que /v1/inventory.
func saleLoadCategories(ctx context.Context, tx pgx.Tx, ids []string) ([]categoryDTO, error) {
	rows, err := tx.Query(ctx, `
		select category_id::text, name, is_user_created is true,
		  coalesce(received_pieces, 0), coalesce(available_pieces, 0),
		  economic_price::text, standard_price::text, premium_price::text
		from public.inventory_summary
		where owner_id = (select auth.uid()) and category_id = any($1::uuid[])
		order by name, category_id`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []categoryDTO{}
	for rows.Next() {
		var c categoryDTO
		if err := rows.Scan(&c.ID, &c.Name, &c.IsUserCreated, &c.ReceivedPieces, &c.AvailablePieces,
			money(&c.Prices.Economic), money(&c.Prices.Standard), money(&c.Prices.Premium)); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// customerLoadMany lee clientes con la misma forma que /v1/customers.
func customerLoadMany(ctx context.Context, tx pgx.Tx, ids []string) ([]customerDTO, error) {
	rows, err := tx.Query(ctx, `
		with c as (`+customerBaseSQL+` and cs.id = any($1::uuid[]))
		select c.id::text, c.name, c.phone, c.is_priority, c.purchases, c.total_spent::text, c.balance::text
		from c order by c.name, c.id`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []customerDTO{}
	for rows.Next() {
		var c customerDTO
		if err := rows.Scan(&c.ID, &c.Name, &c.Phone, &c.Priority, &c.Purchases, money(&c.TotalSpent), money(&c.Balance)); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// saleLoadOne lee la venta con la misma forma que GET /v1/sales/{id}.
func saleLoadOne(ctx context.Context, tx pgx.Tx, id string) (saleDTO, error) {
	sales, err := loadSales(ctx, tx, saleQuery{ID: id, Limit: 1})
	if err != nil {
		return saleDTO{}, err
	}
	if len(sales) == 0 {
		return saleDTO{}, pgx.ErrNoRows
	}
	return sales[0], nil
}

// saleResult arma la respuesta: la venta y lo afectado, leídos en la misma
// transacción que la escritura.
func saleResult(ctx context.Context, tx pgx.Tx, status int, saleID string, refs saleRefs) (writeResult, error) {
	sale, err := saleLoadOne(ctx, tx, saleID)
	if err != nil {
		return writeResult{}, err
	}
	affected, err := saleLoadAffected(ctx, tx, refs)
	if err != nil {
		return writeResult{}, err
	}
	return writeResult{Status: status, Body: saleWriteResult{Sale: sale, Affected: affected}}, nil
}

// saleNotFound responde igual que la base cuando el pedido no existe o es de
// otro negocio.
func saleNotFound() *apiError { return saleFieldError("sale_not_found", "") }

// ---- handlers ----

// createSale registra la venta con register_sale_with_items. El cliente
// nuevo, la venta, el pago y el inventario se confirman juntos.
func (s *Server) createSale(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in saleCreateInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		order, err := in.validate()
		if err != nil {
			return writeResult{}, err
		}
		if in.PaymentStatus == nil || !slices.Contains(paymentStatuses, *in.PaymentStatus) {
			return writeResult{}, saleFieldError("invalid_payment_status", "paymentStatus")
		}
		if in.PaymentMethod == nil || !slices.Contains(salePaymentMethods, *in.PaymentMethod) {
			return writeResult{}, saleFieldError("invalid_payment_method", "paymentMethod")
		}
		var paidAmount *string
		if *in.PaymentStatus == "partial" {
			if in.PaidAmount == nil {
				return writeResult{}, saleFieldError("invalid_first_payment", "paidAmount")
			}
			paid, err := saleParseMoney(*in.PaidAmount, "paidAmount")
			if err != nil {
				return writeResult{}, err
			}
			if !paid.IsPositive() {
				return writeResult{}, saleFieldError("invalid_first_payment", "paidAmount")
			}
			v := saleMoneyArg(paid)
			paidAmount = &v
		} else if in.PaidAmount != nil {
			// Hoy la función lo ignora fuera de partial; se rechaza para no
			// guardar algo distinto de lo que vio el usuario.
			return writeResult{}, saleFieldError("invalid_first_payment", "paidAmount")
		}
		if *in.PaymentStatus != "paid" && !order.hasCustomer() {
			return writeResult{}, saleFieldError("customer_required", "customerId")
		}

		customerID, err := order.resolveCustomer(ctx, tx)
		if err != nil {
			return writeResult{}, err
		}
		var saleID string
		if err := tx.QueryRow(ctx, `select id::text from public.register_sale_with_items(
				p_items => $1::jsonb, p_payment_method => $2, p_customer_id => $3::uuid,
				p_fulfillment_method => $4, p_notes => $5, p_payment_status => $6,
				p_paid_amount => $7::numeric, p_delivery_cost => $8::numeric, p_delivery_charge => $9::numeric)`,
			string(order.items), *in.PaymentMethod, customerID, order.fulfillment, order.notes, *in.PaymentStatus,
			paidAmount, saleMoneyArg(order.deliveryCost), saleMoneyArg(order.deliveryCharge)).Scan(&saleID); err != nil {
			return writeResult{}, err
		}
		refs := newSaleRefs()
		if _, err := saleCollectRefs(ctx, tx, saleID, refs); err != nil {
			return writeResult{}, err
		}
		return saleResult(ctx, tx, http.StatusCreated, saleID, refs)
	})
}

// replaceSale corrige el pedido completo con update_sale_order. affected
// incluye también los lotes, compras, categorías y clientes anteriores.
func (s *Server) replaceSale(w http.ResponseWriter, r *http.Request) {
	id, perr := pathID(r)
	if perr != nil {
		writeParamError(w, perr)
		return
	}
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in saleOrderInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		order, err := in.validate()
		if err != nil {
			return writeResult{}, err
		}
		// Lo anterior también cambia: sus piezas vuelven al inventario.
		refs := newSaleRefs()
		found, err := saleCollectRefs(ctx, tx, id, refs)
		if err != nil {
			return writeResult{}, err
		}
		if !found {
			// Antes de crear el cliente nuevo; la función lo vuelve a comprobar
			// con bloqueo.
			return writeResult{}, saleNotFound()
		}
		customerID, err := order.resolveCustomer(ctx, tx)
		if err != nil {
			return writeResult{}, err
		}
		if _, err := tx.Exec(ctx, `select public.update_sale_order(
				p_sale_id => $1::uuid, p_items => $2::jsonb, p_customer_id => $3::uuid,
				p_fulfillment_method => $4, p_notes => $5,
				p_delivery_cost => $6::numeric, p_delivery_charge => $7::numeric)`,
			id, string(order.items), customerID, order.fulfillment, order.notes,
			saleMoneyArg(order.deliveryCost), saleMoneyArg(order.deliveryCharge)); err != nil {
			return writeResult{}, err
		}
		if _, err := saleCollectRefs(ctx, tx, id, refs); err != nil {
			return writeResult{}, err
		}
		return saleResult(ctx, tx, http.StatusOK, id, refs)
	})
}

// paySaleBalance cobra el saldo completo con complete_sale_payment.
//
// El rol authenticated no tiene UPDATE sobre sales, así que Go no puede hacer
// `select ... for update`. La función sí bloquea la fila (for update) dentro
// de esta misma transacción y cobra el saldo que encuentra en ese momento; el
// bloqueo dura hasta el commit. Después se compara lo cobrado con amount y, si
// difiere, se revierte todo con 409 balance_changed.
func (s *Server) paySaleBalance(w http.ResponseWriter, r *http.Request) {
	id, perr := pathID(r)
	if perr != nil {
		writeParamError(w, perr)
		return
	}
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in salePaymentInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		if in.Amount == nil {
			return writeResult{}, saleFieldError("invalid_amount", "amount")
		}
		amount, err := saleParseMoney(*in.Amount, "amount")
		if err != nil {
			return writeResult{}, err
		}
		if in.Method == nil || !slices.Contains(salePaymentMethods, *in.Method) {
			return writeResult{}, saleFieldError("invalid_payment_method", "method")
		}
		// paid_amount solo cambia con un cobro completo; si otro cobro entra
		// antes del bloqueo, la función responde que ya está pagado.
		var paidBefore finance.Money
		err = tx.QueryRow(ctx, `select paid_amount::text from public.sales
			where id = $1::uuid and owner_id = (select auth.uid())`, id).Scan(money(&paidBefore))
		if errors.Is(err, pgx.ErrNoRows) {
			return writeResult{}, saleNotFound()
		}
		if err != nil {
			return writeResult{}, err
		}
		var total finance.Money
		if err := tx.QueryRow(ctx, `select total::text from public.complete_sale_payment($1::uuid, $2)`,
			id, *in.Method).Scan(money(&total)); err != nil {
			return writeResult{}, err
		}
		if charged := total.Sub(paidBefore); charged.Cmp(amount) != 0 {
			e := saleFieldError("balance_changed", "amount")
			e.Details = map[string]any{"balance": charged}
			return writeResult{}, e
		}
		refs := newSaleRefs()
		if _, err := saleCollectRefs(ctx, tx, id, refs); err != nil {
			return writeResult{}, err
		}
		// Un cobro cambia lo cobrado por compra y el saldo del cliente; no
		// cambia el inventario.
		refs.categories, refs.inventory = map[string]bool{}, map[string]bool{}
		return saleResult(ctx, tx, http.StatusCreated, id, refs)
	})
}

// setSaleDeliveryStatus cambia el estado con update_sale_delivery_status.
func (s *Server) setSaleDeliveryStatus(w http.ResponseWriter, r *http.Request) {
	id, perr := pathID(r)
	if perr != nil {
		writeParamError(w, perr)
		return
	}
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in saleDeliveryStatusInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		if in.DeliveryStatus == nil || !slices.Contains(deliveryStatuses, *in.DeliveryStatus) {
			return writeResult{}, saleFieldError("invalid_delivery_status", "deliveryStatus")
		}
		if _, err := tx.Exec(ctx, `select public.update_sale_delivery_status($1::uuid, $2)`, id, *in.DeliveryStatus); err != nil {
			return writeResult{}, err
		}
		return saleResult(ctx, tx, http.StatusOK, id, newSaleRefs())
	})
}

// replaceCustomer sustituye nombre, teléfono y prioridad del cliente.
func (s *Server) replaceCustomer(w http.ResponseWriter, r *http.Request) {
	id, perr := pathID(r)
	if perr != nil {
		writeParamError(w, perr)
		return
	}
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in customerInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		name, phone, priority, verr := in.normalize()
		if verr != nil {
			return writeResult{}, verr
		}
		tag, err := tx.Exec(ctx, `update public.customers set name = $2, phone = nullif($3, ''), is_priority = $4
			where id = $1::uuid and owner_id = (select auth.uid())`, id, name, phone, priority)
		if err != nil {
			return writeResult{}, err
		}
		if tag.RowsAffected() == 0 {
			return writeResult{}, pgx.ErrNoRows
		}
		detail, err := loadCustomerDetail(ctx, tx, id)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: detail}, nil
	})
}
