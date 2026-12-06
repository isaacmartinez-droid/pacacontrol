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
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// ---- validación común de escrituras de compras, gastos y caja ----

// purchaseMoneyPattern es MoneyInput: cero o más, hasta 10 enteros y dos
// decimales como máximo. Más decimales se rechazan; la base los redondearía.
var purchaseMoneyPattern = regexp.MustCompile(`^\d{1,10}(\.\d{1,2})?$`)

// purchaseInvalid es un 422 con el campo del cuerpo que lo causó.
func purchaseInvalid(code, field, message string) *apiError {
	return &apiError{Status: http.StatusUnprocessableEntity, Code: code, Message: message, Field: field}
}

// purchaseCatalogError arma un error con el texto del catálogo para el código.
func purchaseCatalogError(status int, code string) *apiError {
	message := genericMessages[status]
	if c, err := loadErrorCatalog(); err == nil {
		message = c.message(code, status)
	}
	return &apiError{Status: status, Code: code, Message: message}
}

// purchaseParseMoney valida un monto opcional. present es falso si no llegó.
// Un formato inválido es 422 invalid_amount en el campo dado.
func purchaseParseMoney(raw *string, field string) (m finance.Money, present bool, err *apiError) {
	if raw == nil {
		return finance.Zero, false, nil
	}
	v := strings.TrimSpace(*raw)
	if !purchaseMoneyPattern.MatchString(v) {
		return finance.Zero, true, purchaseInvalid("invalid_amount", field, "Revisa el monto: usa números positivos con hasta dos decimales.")
	}
	m, perr := finance.NewMoney(v)
	if perr != nil {
		return finance.Zero, true, purchaseInvalid("invalid_amount", field, "Revisa el monto: usa números positivos con hasta dos decimales.")
	}
	return m, true, nil
}

// purchaseSQLNumber escribe el decimal exacto para la base o para un jsonb,
// sin pasar por float64 ("007.50" queda como 7.5).
func purchaseSQLNumber(m finance.Money) string { return m.Decimal().String() }

// purchaseParseDate valida una fecha AAAA-MM-DD.
func purchaseParseDate(raw *string) (string, bool) {
	if raw == nil {
		return "", false
	}
	d, err := time.Parse(time.DateOnly, *raw)
	if err != nil {
		return "", false
	}
	return d.Format(time.DateOnly), true
}

// purchaseParseCount lee un entero JSON (sin comillas ni decimales) dentro
// del rango de integer de Postgres. ok es falso si no es un entero válido;
// present, si no llegó o vino null.
func purchaseParseCount(raw json.RawMessage) (n int64, present, ok bool) {
	v := strings.TrimSpace(string(raw))
	if v == "" || v == "null" {
		return 0, false, true
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil || n > math.MaxInt32 || n < math.MinInt32 {
		return 0, true, false
	}
	return n, true, true
}

// purchaseNotes recorta y limita las notas a 1000 caracteres.
func purchaseNotes(raw *string, field string) (string, *apiError) {
	if raw == nil {
		return "", nil
	}
	v := strings.TrimSpace(*raw)
	if utf8.RuneCountInString(v) > 1000 {
		return "", purchaseInvalid("invalid_notes", field, "Las notas admiten hasta 1000 caracteres.")
	}
	return v, nil
}

// purchaseCollapse recorta y une espacios repetidos, como regexp_replace en SQL.
func purchaseCollapse(raw *string) string {
	if raw == nil {
		return ""
	}
	return strings.Join(strings.Fields(*raw), " ")
}

var purchasePriceLevels = []string{"economic", "standard", "premium", "custom"}

// ---- entradas ----

type purchaseOtherExpenseInput struct {
	Concept *string `json:"concept"`
	Amount  *string `json:"amount"`
}

type purchaseCategoryEntryInput struct {
	Name                   *string         `json:"name"`
	Quantity               json.RawMessage `json:"quantity"`
	DamagedPieces          json.RawMessage `json:"damagedPieces"`
	DamageReason           *string         `json:"damageReason"`
	PriceLevel             *string         `json:"priceLevel"`
	CustomRecommendedPrice *string         `json:"customRecommendedPrice"`
}

// purchaseCreateInput es el esquema PurchaseCreate.
type purchaseCreateInput struct {
	PurchaseDate       *string                      `json:"purchaseDate"`
	PurchaseCost       *string                      `json:"purchaseCost"`
	TransportCost      *string                      `json:"transportCost"`
	TargetProfitAmount *string                      `json:"targetProfitAmount"`
	OtherExpenseItems  []purchaseOtherExpenseInput  `json:"otherExpenseItems"`
	CategoryEntries    []purchaseCategoryEntryInput `json:"categoryEntries"`
}

type purchaseInventoryLineInput struct {
	ID                     *string         `json:"id"`
	ReceivedPieces         json.RawMessage `json:"receivedPieces"`
	PriceLevel             *string         `json:"priceLevel"`
	CustomRecommendedPrice *string         `json:"customRecommendedPrice"`
}

// purchaseReplaceInput es el esquema PurchaseReplace. OtherExpenseItems nulo
// o ausente conserva lo guardado; una lista, aunque vacía, lo sustituye.
type purchaseReplaceInput struct {
	PurchaseDate       *string                      `json:"purchaseDate"`
	PurchaseCost       *string                      `json:"purchaseCost"`
	TransportCost      *string                      `json:"transportCost"`
	TargetProfitAmount *string                      `json:"targetProfitAmount"`
	Notes              *string                      `json:"notes"`
	OtherExpenseItems  *[]purchaseOtherExpenseInput `json:"otherExpenseItems"`
	InventoryLines     []purchaseInventoryLineInput `json:"inventoryLines"`
}

type purchaseArchiveInput struct {
	Archived *bool   `json:"archived"`
	Reason   *string `json:"reason"`
}

type purchaseDamageInput struct {
	BaleInventoryID *string         `json:"baleInventoryId"`
	Quantity        json.RawMessage `json:"quantity"`
	Reason          *string         `json:"reason"`
}

// ---- argumentos jsonb de las funciones SQL ----

// Las cantidades y los precios van como números JSON escritos desde el
// decimal exacto (json.Number), nunca desde float64.
type purchaseOtherExpenseArg struct {
	Concept string      `json:"concept"`
	Amount  json.Number `json:"amount"`
}

type purchaseCategoryEntryArg struct {
	Name                   string       `json:"name"`
	Quantity               int64        `json:"quantity"`
	DamagedPieces          int64        `json:"damagedPieces"`
	DamageReason           string       `json:"damageReason,omitempty"`
	PriceLevel             string       `json:"priceLevel"`
	CustomRecommendedPrice *json.Number `json:"customRecommendedPrice,omitempty"`
}

type purchaseInventoryLineArg struct {
	BaleInventoryID        string       `json:"bale_inventory_id"`
	ReceivedQuantity       int64        `json:"received_quantity"`
	PriceLevel             string       `json:"price_level"`
	CustomRecommendedPrice *json.Number `json:"custom_recommended_price"`
}

// purchaseCosts valida los montos comunes de crear y corregir.
type purchaseCosts struct {
	date                          string
	cost, transport, targetProfit finance.Money
}

func purchaseValidateCosts(date, cost, transport, profit *string, transportRequired bool) (purchaseCosts, *apiError) {
	var out purchaseCosts
	var ok bool
	if out.date, ok = purchaseParseDate(date); !ok {
		return out, purchaseInvalid("invalid_purchase_costs", "purchaseDate", "Escribe la fecha de compra con el formato AAAA-MM-DD.")
	}
	var present bool
	var err *apiError
	if out.cost, present, err = purchaseParseMoney(cost, "purchaseCost"); err != nil {
		return out, err
	}
	if !present || !out.cost.IsPositive() {
		return out, purchaseInvalid("invalid_purchase_costs", "purchaseCost", "Escribe un costo de compra mayor que cero.")
	}
	if out.transport, present, err = purchaseParseMoney(transport, "transportCost"); err != nil {
		return out, err
	}
	if !present && transportRequired {
		return out, purchaseInvalid("invalid_purchase_costs", "transportCost", "Escribe el costo de transporte, aunque sea cero.")
	}
	if out.targetProfit, present, err = purchaseParseMoney(profit, "targetProfitAmount"); err != nil {
		return out, err
	}
	if !present && transportRequired {
		return out, purchaseInvalid("invalid_purchase_costs", "targetProfitAmount", "Escribe la ganancia deseada, aunque sea cero.")
	}
	return out, nil
}

// purchaseOtherExpenses valida el desglose de otros gastos y lo serializa.
func purchaseOtherExpenses(items []purchaseOtherExpenseInput) (string, *apiError) {
	if len(items) > 50 {
		return "", purchaseInvalid("invalid_other_expenses", "otherExpenseItems", "Una compra admite como máximo 50 otros gastos.")
	}
	args := make([]purchaseOtherExpenseArg, 0, len(items))
	for i, item := range items {
		field := fmt.Sprintf("otherExpenseItems[%d]", i)
		concept := purchaseCollapse(item.Concept)
		if n := utf8.RuneCountInString(concept); n < 1 || n > 160 {
			return "", purchaseInvalid("invalid_other_expenses", field+".concept", "Escribe el concepto de cada otro gasto (hasta 160 caracteres).")
		}
		amount, present, err := purchaseParseMoney(item.Amount, field+".amount")
		if err != nil {
			return "", err
		}
		if !present || !amount.IsPositive() {
			return "", purchaseInvalid("invalid_other_expenses", field+".amount", "Cada otro gasto necesita un monto mayor que cero.")
		}
		args = append(args, purchaseOtherExpenseArg{Concept: concept, Amount: json.Number(purchaseSQLNumber(amount))})
	}
	b, err := json.Marshal(args)
	if err != nil {
		return "", purchaseInvalid("invalid_other_expenses", "otherExpenseItems", "Revisa los otros gastos.")
	}
	return string(b), nil
}

// purchaseCustomPrice valida el precio personalizado según el nivel: obligatorio
// y mayor que cero con custom; ausente o cero con los demás niveles.
func purchaseCustomPrice(level string, raw *string, field string) (*json.Number, *apiError) {
	price, present, err := purchaseParseMoney(raw, field)
	if err != nil {
		return nil, err
	}
	if level != "custom" {
		if present && !price.IsZero() {
			return nil, purchaseInvalid("invalid_custom_price", field, "El precio personalizado solo se usa con el nivel personalizado.")
		}
		return nil, nil
	}
	if !price.IsPositive() {
		return nil, purchaseInvalid("invalid_custom_price", field, "Escribe un precio personalizado mayor que cero.")
	}
	n := json.Number(purchaseSQLNumber(price))
	return &n, nil
}

func purchaseCategoryEntries(entries []purchaseCategoryEntryInput) (string, *apiError) {
	if len(entries) < 1 || len(entries) > 100 {
		return "", purchaseInvalid("invalid_categories", "categoryEntries", "Agrega entre 1 y 100 categorías a la compra.")
	}
	seen := map[string]bool{}
	args := make([]purchaseCategoryEntryArg, 0, len(entries))
	for i, e := range entries {
		field := fmt.Sprintf("categoryEntries[%d]", i)
		name := purchaseCollapse(e.Name)
		if n := utf8.RuneCountInString(name); n < 1 || n > 80 {
			return "", purchaseInvalid("invalid_categories", field+".name", "Escribe el nombre de cada categoría (hasta 80 caracteres).")
		}
		if key := strings.ToLower(name); seen[key] {
			return "", purchaseInvalid("invalid_categories", field+".name", "No repitas categorías en la misma compra.")
		} else {
			seen[key] = true
		}
		quantity, present, ok := purchaseParseCount(e.Quantity)
		if !ok || !present || quantity < 1 {
			return "", purchaseInvalid("invalid_quantity", field+".quantity", "Escribe una cantidad entera mayor que cero.")
		}
		damaged, _, ok := purchaseParseCount(e.DamagedPieces)
		if !ok || damaged < 0 || damaged > quantity {
			return "", purchaseInvalid("invalid_damage", field+".damagedPieces", "Los daños deben ser un número entero entre cero y la cantidad recibida.")
		}
		reason := ""
		if e.DamageReason != nil {
			reason = strings.TrimSpace(*e.DamageReason)
		}
		if damaged > 0 && (reason == "" || utf8.RuneCountInString(reason) > 500) {
			return "", purchaseInvalid("invalid_damage", field+".damageReason", "Escribe el motivo de los daños (hasta 500 caracteres).")
		}
		if damaged == 0 {
			reason = ""
		}
		level := ""
		if e.PriceLevel != nil {
			level = *e.PriceLevel
		}
		if !slices.Contains(purchasePriceLevels, level) {
			return "", purchaseInvalid("invalid_price_level", field+".priceLevel", "Elige un nivel de precio.")
		}
		custom, err := purchaseCustomPrice(level, e.CustomRecommendedPrice, field+".customRecommendedPrice")
		if err != nil {
			return "", err
		}
		args = append(args, purchaseCategoryEntryArg{Name: name, Quantity: quantity, DamagedPieces: damaged,
			DamageReason: reason, PriceLevel: level, CustomRecommendedPrice: custom})
	}
	b, err := json.Marshal(args)
	if err != nil {
		return "", purchaseInvalid("invalid_categories", "categoryEntries", "Revisa las categorías de la compra.")
	}
	return string(b), nil
}

func purchaseInventoryLines(lines []purchaseInventoryLineInput) (string, *apiError) {
	if len(lines) < 1 {
		return "", purchaseInvalid("purchase_lines_mismatch", "inventoryLines", "Incluye todas las categorías de la compra.")
	}
	seen := map[string]bool{}
	args := make([]purchaseInventoryLineArg, 0, len(lines))
	for i, l := range lines {
		field := fmt.Sprintf("inventoryLines[%d]", i)
		if l.ID == nil || !isUUID(*l.ID) || seen[strings.ToLower(*l.ID)] {
			return "", purchaseInvalid("purchase_lines_mismatch", field+".id", "Cada categoría de la compra debe aparecer una sola vez.")
		}
		id := strings.ToLower(*l.ID)
		seen[id] = true
		received, present, ok := purchaseParseCount(l.ReceivedPieces)
		if !ok || !present || received < 1 {
			return "", purchaseInvalid("invalid_quantity", field+".receivedPieces", "Escribe una cantidad entera mayor que cero.")
		}
		level := ""
		if l.PriceLevel != nil {
			level = *l.PriceLevel
		}
		if !slices.Contains(purchasePriceLevels, level) {
			return "", purchaseInvalid("invalid_price_level", field+".priceLevel", "Elige un nivel de precio.")
		}
		custom, err := purchaseCustomPrice(level, l.CustomRecommendedPrice, field+".customRecommendedPrice")
		if err != nil {
			return "", err
		}
		args = append(args, purchaseInventoryLineArg{BaleInventoryID: id, ReceivedQuantity: received, PriceLevel: level, CustomRecommendedPrice: custom})
	}
	b, err := json.Marshal(args)
	if err != nil {
		return "", purchaseInvalid("purchase_lines_mismatch", "inventoryLines", "Revisa las categorías de la compra.")
	}
	return string(b), nil
}

// ---- respuestas ----

// purchaseAffected es el esquema Affected para compras y daños. Customers
// siempre va vacío: estas escrituras no cambian clientes.
type purchaseAffected struct {
	Categories    []categoryDTO      `json:"categories"`
	BaleInventory []baleInventoryDTO `json:"baleInventory"`
	Purchases     []purchaseDTO      `json:"purchases"`
	Customers     []any              `json:"customers"`
}

type purchaseWriteResult struct {
	Purchase purchaseDetail   `json:"purchase"`
	Affected purchaseAffected `json:"affected"`
}

type purchaseDamageWriteResult struct {
	DamagedProduct damagedProductDTO `json:"damagedProduct"`
	Affected       purchaseAffected  `json:"affected"`
}

// purchaseLoadCategories lee las categorías dadas de inventory_summary, con la
// misma forma que GET /v1/inventory.
func purchaseLoadCategories(ctx context.Context, tx pgx.Tx, ids []string) ([]categoryDTO, error) {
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
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (c categoryDTO, err error) {
		err = row.Scan(&c.ID, &c.Name, &c.IsUserCreated, &c.ReceivedPieces, &c.AvailablePieces,
			money(&c.Prices.Economic), money(&c.Prices.Standard), money(&c.Prices.Premium))
		return c, err
	})
}

// purchaseLoadAffected arma affected para una compra: sus categorías, todos
// sus lotes y la propia compra.
func purchaseLoadAffected(ctx context.Context, tx pgx.Tx, purchase purchaseDTO, inventory []baleInventoryDTO) (purchaseAffected, error) {
	var categoryIDs []string
	for _, line := range inventory {
		if !slices.Contains(categoryIDs, line.CategoryID) {
			categoryIDs = append(categoryIDs, line.CategoryID)
		}
	}
	categories, err := purchaseLoadCategories(ctx, tx, categoryIDs)
	if err != nil {
		return purchaseAffected{}, err
	}
	if inventory == nil {
		inventory = []baleInventoryDTO{}
	}
	return purchaseAffected{Categories: categories, BaleInventory: inventory,
		Purchases: []purchaseDTO{purchase}, Customers: []any{}}, nil
}

// purchaseLoadResult lee la compra ya escrita, con el mismo detalle que GET
// /v1/purchases/{id}, y lo afectado, dentro de la misma transacción.
func purchaseLoadResult(ctx context.Context, tx pgx.Tx, id string) (purchaseWriteResult, error) {
	var out purchaseWriteResult
	purchases, inventory, err := loadPurchasesWithFinancials(ctx, tx, []string{id})
	if err != nil {
		return out, err
	}
	if len(purchases) == 0 {
		return out, pgx.ErrNoRows
	}
	out.Purchase.purchaseWithFinancials = purchases[0]
	out.Purchase.Inventory = inventory[id]
	if out.Purchase.Inventory == nil {
		out.Purchase.Inventory = []baleInventoryDTO{}
	}
	rows, err := tx.Query(ctx, `
		select id::text, bale_id::text, concept, amount::text, sort_order, created_at
		from public.bale_other_expense_items
		where owner_id = (select auth.uid()) and bale_id = $1::uuid
		order by sort_order, id`, id)
	if err != nil {
		return out, err
	}
	out.Purchase.OtherExpenseItems, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (e otherExpenseItemDTO, err error) {
		err = row.Scan(&e.ID, &e.BaleID, &e.Concept, money(&e.Amount), &e.SortOrder, &e.CreatedAt)
		e.CreatedAt = e.CreatedAt.UTC()
		return e, err
	})
	if err != nil {
		return out, err
	}
	out.Affected, err = purchaseLoadAffected(ctx, tx, purchases[0].purchaseDTO, out.Purchase.Inventory)
	return out, err
}

// ---- handlers ----

func (s *Server) createPurchase(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in purchaseCreateInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		costs, verr := purchaseValidateCosts(in.PurchaseDate, in.PurchaseCost, in.TransportCost, in.TargetProfitAmount, false)
		if verr != nil {
			return writeResult{}, verr
		}
		other, verr := purchaseOtherExpenses(in.OtherExpenseItems)
		if verr != nil {
			return writeResult{}, verr
		}
		entries, verr := purchaseCategoryEntries(in.CategoryEntries)
		if verr != nil {
			return writeResult{}, verr
		}
		var id string
		if err := tx.QueryRow(ctx, `select id::text from public.create_bale_with_expense_details(
			$1::date, $2::text::numeric, $3::text::numeric, $4::text::numeric, $5::jsonb, $6::jsonb)`,
			costs.date, purchaseSQLNumber(costs.cost), purchaseSQLNumber(costs.transport),
			purchaseSQLNumber(costs.targetProfit), entries, other).Scan(&id); err != nil {
			return writeResult{}, err
		}
		res, err := purchaseLoadResult(ctx, tx, id)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusCreated, Body: res}, nil
	})
}

func (s *Server) replacePurchase(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeParamError(w, err)
		return
	}
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in purchaseReplaceInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		costs, verr := purchaseValidateCosts(in.PurchaseDate, in.PurchaseCost, in.TransportCost, in.TargetProfitAmount, true)
		if verr != nil {
			return writeResult{}, verr
		}
		notes, verr := purchaseNotes(in.Notes, "notes")
		if verr != nil {
			return writeResult{}, verr
		}
		// nil conserva el desglose guardado.
		var other *string
		if in.OtherExpenseItems != nil {
			v, verr := purchaseOtherExpenses(*in.OtherExpenseItems)
			if verr != nil {
				return writeResult{}, verr
			}
			other = &v
		}
		lines, verr := purchaseInventoryLines(in.InventoryLines)
		if verr != nil {
			return writeResult{}, verr
		}
		if _, err := tx.Exec(ctx, `select public.update_bale_with_expense_details(
			$1::uuid, $2::date, $3::text::numeric, $4::text::numeric, $5::text::numeric, $6::jsonb, $7::jsonb, nullif($8, ''))`,
			id, costs.date, purchaseSQLNumber(costs.cost), purchaseSQLNumber(costs.transport),
			purchaseSQLNumber(costs.targetProfit), lines, other, notes); err != nil {
			return writeResult{}, err
		}
		res, err := purchaseLoadResult(ctx, tx, id)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: res}, nil
	})
}

func (s *Server) setPurchaseArchived(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeParamError(w, err)
		return
	}
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in purchaseArchiveInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		if in.Archived == nil {
			return writeResult{}, purchaseInvalid("invalid_archive_state", "archived", "Indica si la compra se archiva o se reactiva.")
		}
		reason := ""
		if in.Reason != nil {
			reason = strings.TrimSpace(*in.Reason)
		}
		if utf8.RuneCountInString(reason) > 500 {
			return writeResult{}, purchaseInvalid("invalid_archive_state", "reason", "El motivo admite hasta 500 caracteres.")
		}
		// authenticated no tiene UPDATE sobre bales, así que no puede usar
		// "for update". Un bloqueo de la transacción por compra ordena los
		// cambios simultáneos: el segundo lee el estado que dejó el primero.
		if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('bale-archive:' || $1::text, 0))`, id); err != nil {
			return writeResult{}, err
		}
		var archived bool
		err := tx.QueryRow(ctx, `select archived_at is not null from public.bales
			where id = $1::uuid and owner_id = (select auth.uid())`, id).Scan(&archived)
		if errors.Is(err, pgx.ErrNoRows) {
			return writeResult{}, purchaseCatalogError(http.StatusNotFound, "purchase_not_found")
		}
		if err != nil {
			return writeResult{}, err
		}
		// Si ya está en ese estado no se llama a la función: cambiaría la
		// fecha de archivo y agregaría otra entrada al historial.
		if archived != *in.Archived {
			if _, err := tx.Exec(ctx, `select public.set_bale_archived($1::uuid, $2, nullif($3, ''))`,
				id, *in.Archived, reason); err != nil {
				return writeResult{}, err
			}
		}
		res, err := purchaseLoadResult(ctx, tx, id)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: res}, nil
	})
}

func (s *Server) createDamagedProduct(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in purchaseDamageInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		if in.BaleInventoryID == nil || !isUUID(*in.BaleInventoryID) {
			return writeResult{}, purchaseInvalid("inventory_not_found", "baleInventoryId", "Elige la compra y la categoría del producto dañado.")
		}
		quantity, present, ok := purchaseParseCount(in.Quantity)
		if !ok || !present || quantity < 1 {
			return writeResult{}, purchaseInvalid("invalid_quantity", "quantity", "Escribe una cantidad entera mayor que cero.")
		}
		reason := ""
		if in.Reason != nil {
			reason = strings.TrimSpace(*in.Reason)
		}
		if n := utf8.RuneCountInString(reason); n < 1 || n > 500 {
			return writeResult{}, purchaseInvalid("invalid_damage", "reason", "Escribe el motivo del daño (hasta 500 caracteres).")
		}
		var damageID string
		if err := tx.QueryRow(ctx, `select id::text from public.register_damaged_product($1::uuid, $2::integer, $3)`,
			strings.ToLower(*in.BaleInventoryID), quantity, reason).Scan(&damageID); err != nil {
			return writeResult{}, err
		}
		var res purchaseDamageWriteResult
		var baleID string
		err := tx.QueryRow(ctx, `select d.id::text, b.archived_at is not null, b.code, c.name, d.quantity, d.reason, d.reported_at, b.id::text
			from public.damaged_products d
			join public.bale_inventory bi on bi.id = d.bale_inventory_id
			join public.bales b on b.id = bi.bale_id
			join public.categories c on c.id = bi.category_id
			where d.id = $1::uuid`, damageID).Scan(&res.DamagedProduct.ID, &res.DamagedProduct.IsArchived,
			&res.DamagedProduct.BaleCode, &res.DamagedProduct.Category, &res.DamagedProduct.Quantity,
			&res.DamagedProduct.Reason, &res.DamagedProduct.ReportedAt, &baleID)
		if err != nil {
			return writeResult{}, err
		}
		res.DamagedProduct.ReportedAt = res.DamagedProduct.ReportedAt.UTC()
		// Un daño cambia el costo unitario de toda la compra: van todos sus
		// lotes, pero solo la categoría del lote dañado.
		purchases, err := loadPurchases(ctx, tx, purchaseQuery{IDs: []string{baleID}})
		if err != nil {
			return writeResult{}, err
		}
		if len(purchases) == 0 {
			return writeResult{}, pgx.ErrNoRows
		}
		inventory, err := loadBaleInventory(ctx, tx, "p.bale_id = $1::uuid", baleID)
		if err != nil {
			return writeResult{}, err
		}
		var damagedLine []baleInventoryDTO
		for _, line := range inventory {
			if line.ID == strings.ToLower(*in.BaleInventoryID) {
				damagedLine = append(damagedLine, line)
			}
		}
		res.Affected, err = purchaseLoadAffected(ctx, tx, purchases[0], damagedLine)
		if err != nil {
			return writeResult{}, err
		}
		res.Affected.BaleInventory = inventory
		return writeResult{Status: http.StatusCreated, Body: res}, nil
	})
}
