package httpapi_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
)

// Cuentas propias de las escrituras de ventas y clientes.
const (
	saleOwner     = "5a1e5a1e-0000-4000-8000-000000000001"
	saleOther     = "5a1e5a1e-0000-4000-8000-000000000002"
	saleSuspended = "5a1e5a1e-0000-4000-8000-000000000003"
)

var (
	saleSeedOnce sync.Once
	saleSeedErr  error
	saleKeySeq   atomic.Int64
)

func seedSaleWrites(t *testing.T) {
	t.Helper()
	saleSeedOnce.Do(func() {
		ctx := context.Background()
		if _, saleSeedErr = database.Pool.Exec(ctx, `insert into auth.users (id) values ($1), ($2), ($3)`,
			saleOwner, saleOther, saleSuspended); saleSeedErr != nil {
			return
		}
		if _, saleSeedErr = database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id in ($1, $2)`,
			saleOwner, saleOther); saleSeedErr != nil {
			return
		}
		for _, owner := range []string{saleOwner, saleOther} {
			saleSeedErr = database.AsUser(ctx, owner, db.ReadWrite, func(tx pgx.Tx) error {
				s := &step{ctx: ctx, tx: tx}
				s.exec(`select public.complete_business_onboarding('Tienda Ventas', 'manual', 'batches', false, 'both',
					array['pickup','delivery'], array['Pantalones'], null)`)
				return s.err
			})
			if saleSeedErr != nil {
				return
			}
		}
	})
	if saleSeedErr != nil {
		t.Fatalf("no se pudieron crear las cuentas de ventas: %v", saleSeedErr)
	}
}

// saleKey devuelve una clave de idempotencia nueva.
func saleKey() string {
	return fmt.Sprintf("5a1e5a1e-aaaa-4aaa-8aaa-%012d", saleKeySeq.Add(1))
}

// saleAs ejecuta fn como la cuenta dada, con las funciones SQL reales.
func saleAs(t *testing.T, owner string, fn func(s *step)) {
	t.Helper()
	ctx := context.Background()
	if err := database.AsUser(ctx, owner, db.ReadWrite, func(tx pgx.Tx) error {
		s := &step{ctx: ctx, tx: tx}
		fn(s)
		return s.err
	}); err != nil {
		t.Fatal(err)
	}
}

// saleStock es una compra nueva con 10 pantalones y 10 blusas; el costo
// unitario estimado es 100.
type saleStock struct {
	bale, pants, blouses, catPants, catBlouses string
}

func newSaleStock(t *testing.T, owner string) saleStock {
	t.Helper()
	var st saleStock
	saleAs(t, owner, func(s *step) {
		st.bale = s.bale("2026-11-01", "2000", "0", "0",
			`[{"name":"Pantalones","quantity":10,"damagedPieces":0,"priceLevel":"economic"},
			  {"name":"Blusas","quantity":10,"damagedPieces":0,"priceLevel":"economic"}]`, `[]`)
		st.pants, st.blouses = s.inventory(st.bale, "Pantalones"), s.inventory(st.bale, "Blusas")
		st.catPants, st.catBlouses = s.category(st.pants), s.category(st.blouses)
	})
	return st
}

func saleCustomer(t *testing.T, owner, name string) string {
	t.Helper()
	var id string
	saleAs(t, owner, func(s *step) { id = s.customer(name, "", false) })
	return id
}

// saleSQL registra una venta directamente con register_sale_with_items.
func saleSQL(t *testing.T, owner, items, customer, fulfillment, status, paid, cost, charge string) string {
	t.Helper()
	var id string
	saleAs(t, owner, func(s *step) {
		id = s.sale(items, "cash", customer, fulfillment, "2026-11-02T15:00:00Z", status, paid, cost, charge)
	})
	return id
}

// saleItem arma un SaleItemInput; lines alterna cantidad y precio.
func saleItem(category, inventory string, lines ...any) string {
	var parts []string
	for i := 0; i+1 < len(lines); i += 2 {
		parts = append(parts, fmt.Sprintf(`{"quantity":%v,"unitPrice":%q}`, lines[i], lines[i+1]))
	}
	return fmt.Sprintf(`{"categoryId":%q,"baleInventoryId":%q,"priceLines":[%s]}`, category, inventory, strings.Join(parts, ","))
}

func saleScalar(t *testing.T, sql string, args ...any) string {
	t.Helper()
	var v string
	if err := database.Pool.QueryRow(context.Background(), sql, args...).Scan(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func saleAvailable(t *testing.T, inventory string) string {
	t.Helper()
	return saleScalar(t, `select available_quantity::text from public.bale_inventory where id = $1`, inventory)
}

func saleKeyStored(t *testing.T, owner, key string) bool {
	t.Helper()
	return saleScalar(t, `select count(*)::text from public.api_idempotency_keys where owner_id = $1 and key = $2`, owner, key) != "0"
}

func saleCountSales(t *testing.T, owner string) string {
	t.Helper()
	return saleScalar(t, `select count(*)::text from public.sales where owner_id = $1`, owner)
}

// saleSameJSON compara dos respuestas por contenido: la repetida sale de un
// jsonb, que no conserva el orden de las claves.
func saleSameJSON(t *testing.T, a, b string) bool {
	t.Helper()
	var x, y any
	if err := json.Unmarshal([]byte(a), &x); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(b), &y); err != nil {
		t.Fatal(err)
	}
	return reflect.DeepEqual(x, y)
}

func saleErrorField(body map[string]any) any {
	if e, ok := body["error"].(map[string]any); ok {
		return e["field"]
	}
	return nil
}

func saleErrorDetails(body map[string]any) map[string]any {
	if e, ok := body["error"].(map[string]any); ok {
		d, _ := e["details"].(map[string]any)
		return d
	}
	return nil
}

func saleObj(t *testing.T, v any) map[string]any {
	t.Helper()
	m, ok := v.(map[string]any)
	if !ok {
		t.Fatalf("esperaba un objeto, obtuve %T: %v", v, v)
	}
	return m
}

func saleList(t *testing.T, affected map[string]any, name string) []map[string]any {
	t.Helper()
	raw, ok := affected[name].([]any)
	if !ok {
		t.Fatalf("affected.%s debe ser una lista: %v", name, affected[name])
	}
	return mapsOf(raw)
}

// saleExpectAffected comprueba los ids de cada lista de affected.
func saleExpectAffected(t *testing.T, body map[string]any, categories, inventory, purchases, customers []string) {
	t.Helper()
	affected := saleObj(t, body["affected"])
	expectIDs(t, "affected.categories", ids(saleList(t, affected, "categories")), categories...)
	expectIDs(t, "affected.baleInventory", ids(saleList(t, affected, "baleInventory")), inventory...)
	expectIDs(t, "affected.purchases", ids(saleList(t, affected, "purchases")), purchases...)
	expectIDs(t, "affected.customers", ids(saleList(t, affected, "customers")), customers...)
}

func saleExpectError(t *testing.T, code int, body map[string]any, status int, want, field string) {
	t.Helper()
	if code != status || errCode(body) != want {
		t.Fatalf("esperaba %d %s, obtuve %d %v", status, want, code, body)
	}
	if field != "" && saleErrorField(body) != field {
		t.Fatalf("esperaba field %q, obtuve %v", field, saleErrorField(body))
	}
}

func TestCreateSale(t *testing.T) {
	seedSaleWrites(t)
	tok := token(t, saleOwner, nil)

	t.Run("venta pagada con valores exactos", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		key := saleKey()
		payload := `{"items":[` + saleItem(st.catPants, st.pants, 2, "150.50") + `,` + saleItem(st.catBlouses, st.blouses, 1, "99.99") + `],
			"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash","notes":"  Nota  "}`
		rec, body := doWrite(t, http.MethodPost, "/v1/sales", tok, key, payload)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		sale := saleObj(t, body["sale"])
		expectFields(t, "venta", sale, map[string]any{
			"customerId": nil, "customerName": "Venta de mostrador", "pieces": 3.0,
			"total": "400.99", "merchandiseTotal": "400.99", "estimatedMerchandiseCost": "300.00",
			"estimatedProfit": "100.99", "deliveryCost": "0.00", "deliveryCharge": "0.00",
			"fulfillmentMethod": "pickup", "paymentStatus": "paid", "paymentMethod": "cash",
			"paidAmount": "400.99", "balance": "0.00", "firstPaymentAmount": "400.99",
			"firstPaymentMethod": "cash", "deliveryStatus": "to_prepare", "notes": "Nota",
		})
		if sale["firstPaymentAt"] == nil {
			t.Error("falta firstPaymentAt")
		}
		if got := saleAvailable(t, st.pants) + "/" + saleAvailable(t, st.blouses); got != "8/9" {
			t.Fatalf("inventario disponible %s; esperaba 8/9", got)
		}
		saleExpectAffected(t, body, []string{st.catBlouses, st.catPants}, slices.Sorted(slices.Values([]string{st.pants, st.blouses})), []string{st.bale}, nil)
		affected := saleObj(t, body["affected"])
		expectFields(t, "lote", byID(t, saleList(t, affected, "baleInventory"), st.pants), map[string]any{"availablePieces": 8.0, "soldPieces": 2.0})
		expectFields(t, "compra", saleList(t, affected, "purchases")[0], map[string]any{
			"soldPieces": 3.0, "availablePieces": 17.0, "currentRevenue": "400.99", "collectedAmount": "400.99",
		})
		if saleObj(t, saleList(t, affected, "purchases")[0]["financials"]) == nil {
			t.Error("la compra debe traer sus finanzas")
		}

		// Reintento: misma respuesta, sin otra venta ni más inventario vendido.
		before := saleCountSales(t, saleOwner)
		again, _ := doWrite(t, http.MethodPost, "/v1/sales", tok, key, payload)
		if again.Code != http.StatusCreated || again.Header().Get("Idempotency-Replayed") != "true" || !saleSameJSON(t, again.Body.String(), rec.Body.String()) {
			t.Fatalf("no repitió la respuesta: %d %q", again.Code, again.Header().Get("Idempotency-Replayed"))
		}
		if saleCountSales(t, saleOwner) != before || saleAvailable(t, st.pants) != "8" {
			t.Fatal("el reintento no debe registrar otra venta")
		}
	})

	t.Run("cliente nuevo, pago parcial y envío", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		payload := `{"items":[` + saleItem(st.catPants, st.pants, 2, "150") + `],
			"newCustomer":{"name":"  Nueva   Clienta ","phone":"8888-1111"},
			"fulfillmentMethod":"delivery","deliveryCost":"30","deliveryCharge":"40.00",
			"paymentStatus":"partial","paymentMethod":"transfer","paidAmount":"100.5"}`
		rec, body := doWrite(t, http.MethodPost, "/v1/sales", tok, saleKey(), payload)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		sale := saleObj(t, body["sale"])
		expectFields(t, "venta", sale, map[string]any{
			"customerName": "Nueva Clienta", "total": "340.00", "merchandiseTotal": "300.00",
			"deliveryCost": "30.00", "deliveryCharge": "40.00", "fulfillmentMethod": "delivery",
			"estimatedMerchandiseCost": "200.00", "estimatedProfit": "110.00",
			"paymentStatus": "partial", "paidAmount": "100.50", "balance": "239.50",
			"firstPaymentAmount": "100.50", "firstPaymentMethod": "transfer",
		})
		customerID, _ := sale["customerId"].(string)
		if customerID == "" || countCustomers(t, saleOwner, "Nueva Clienta") != 1 {
			t.Fatalf("debía crear un cliente: %v", sale["customerId"])
		}
		saleExpectAffected(t, body, []string{st.catPants}, []string{st.pants}, []string{st.bale}, []string{customerID})
		expectFields(t, "cliente", saleList(t, saleObj(t, body["affected"]), "customers")[0], map[string]any{
			"name": "Nueva Clienta", "phone": "8888-1111", "purchases": 1.0, "balance": "239.50",
		})
	})

	// Hallazgo A2: reintentar una venta fallida con cliente nuevo duplicaba el
	// cliente, porque se guardaba antes y por separado.
	t.Run("una venta fallida no deja cliente huérfano", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		key := saleKey()
		payload := `{"items":[` + saleItem(st.catPants, st.pants, 11, "100") + `],"newCustomer":{"name":"Clienta A2"},
			"fulfillmentMethod":"pickup","paymentStatus":"pending","paymentMethod":"cash"}`
		for attempt := 0; attempt < 2; attempt++ {
			rec, body := doWrite(t, http.MethodPost, "/v1/sales", tok, key, payload)
			if rec.Code != http.StatusConflict || errCode(body) != "insufficient_stock" || saleErrorDetails(body)["available"] != 10.0 {
				t.Fatalf("intento %d: esperaba 409 insufficient_stock con available 10, obtuve %d %v", attempt, rec.Code, body)
			}
			if n := countCustomers(t, saleOwner, "Clienta A2"); n != 0 {
				t.Fatalf("intento %d: quedaron %d clientes huérfanos", attempt, n)
			}
		}
		if saleKeyStored(t, saleOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
		// Corregido, se guarda una sola vez con su cliente.
		fixed := strings.Replace(payload, `"quantity":11`, `"quantity":10`, 1)
		k2 := saleKey()
		for range 2 {
			rec, _ := doWrite(t, http.MethodPost, "/v1/sales", tok, k2, fixed)
			if rec.Code != http.StatusCreated {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
		}
		if n := countCustomers(t, saleOwner, "Clienta A2"); n != 1 {
			t.Fatalf("hay %d clientes; debía haber 1", n)
		}
		if saleAvailable(t, st.pants) != "0" {
			t.Fatal("el reintento no debe vender dos veces")
		}
	})

	t.Run("rechazos", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		customer := saleCustomer(t, saleOwner, "Clienta Rechazos")
		otherStock := newSaleStock(t, saleOther)
		otherCustomer := saleCustomer(t, saleOther, "Clienta Ajena")
		pants := saleItem(st.catPants, st.pants, 1, "100")
		base := func(extra string) string {
			return `{"items":[` + pants + `],"paymentMethod":"cash"` + extra + `}`
		}
		for name, tc := range map[string]struct {
			body          string
			status        int
			code, field   string
			orphanCusName string
		}{
			"cliente y cliente nuevo":    {base(`,"fulfillmentMethod":"pickup","paymentStatus":"paid","customerId":"` + customer + `","newCustomer":{"name":"Doble"}`), 422, "customer_conflict", "newCustomer", "Doble"},
			"pendiente sin cliente":      {base(`,"fulfillmentMethod":"pickup","paymentStatus":"pending"`), 422, "customer_required", "customerId", ""},
			"envío sin cliente":          {base(`,"fulfillmentMethod":"delivery","deliveryCost":"10","paymentStatus":"paid"`), 422, "customer_required", "customerId", ""},
			"envío sin costo":            {base(`,"fulfillmentMethod":"delivery","paymentStatus":"paid","customerId":"` + customer + `"`), 422, "delivery_cost_required", "deliveryCost", ""},
			"retiro con envío":           {base(`,"fulfillmentMethod":"pickup","paymentStatus":"paid","deliveryCharge":"5"`), 422, "delivery_not_allowed", "deliveryCharge", ""},
			"tres decimales":             {`{"items":[` + saleItem(st.catPants, st.pants, 1, "1.999") + `],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`, 422, "invalid_amount", "items[0].priceLines[0].unitPrice", ""},
			"precio cero":                {`{"items":[` + saleItem(st.catPants, st.pants, 1, "0") + `],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`, 422, "invalid_price_line", "items[0].priceLines[0].unitPrice", ""},
			"cantidad cero":              {`{"items":[` + saleItem(st.catPants, st.pants, 0, "10") + `],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`, 422, "invalid_price_line", "items[0].priceLines[0].quantity", ""},
			"precio como número":         {`{"items":[{"categoryId":"` + st.catPants + `","baleInventoryId":"` + st.pants + `","priceLines":[{"quantity":1,"unitPrice":100}]}],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`, 400, "invalid_body", "", ""},
			"sin artículos":              {`{"items":[],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`, 422, "items_required", "items", ""},
			"artículo repetido":          {`{"items":[` + pants + `,` + pants + `],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`, 422, "duplicate_item", "items[1].baleInventoryId", ""},
			"sin forma de entrega":       {base(`,"paymentStatus":"paid"`), 422, "invalid_fulfillment_method", "fulfillmentMethod", ""},
			"sin estado de pago":         {base(`,"fulfillmentMethod":"pickup"`), 422, "invalid_payment_status", "paymentStatus", ""},
			"método inválido":            {`{"items":[` + pants + `],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"bitcoin"}`, 422, "invalid_payment_method", "paymentMethod", ""},
			"abono fuera de parcial":     {base(`,"fulfillmentMethod":"pickup","paymentStatus":"paid","paidAmount":"10"`), 422, "invalid_first_payment", "paidAmount", ""},
			"abono igual al total":       {base(`,"fulfillmentMethod":"pickup","paymentStatus":"partial","paidAmount":"100","customerId":"` + customer + `"`), 422, "invalid_first_payment", "", ""},
			"notas muy largas":           {base(`,"fulfillmentMethod":"pickup","paymentStatus":"paid","notes":"` + strings.Repeat("n", 1001) + `"`), 422, "invalid_notes", "notes", ""},
			"cliente nuevo sin nombre":   {base(`,"fulfillmentMethod":"pickup","paymentStatus":"paid","newCustomer":{"name":"  "}`), 422, "invalid_customer", "newCustomer.name", ""},
			"cliente de otro negocio":    {base(`,"fulfillmentMethod":"pickup","paymentStatus":"paid","customerId":"` + otherCustomer + `"`), 422, "customer_not_found", "", ""},
			"inventario de otro negocio": {`{"items":[` + saleItem(otherStock.catPants, otherStock.pants, 1, "100") + `],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`, 422, "inventory_not_found", "", ""},
			"categoría equivocada":       {`{"items":[` + saleItem(st.catBlouses, st.pants, 1, "100") + `],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`, 422, "inventory_mismatch", "", ""},
			"campo desconocido":          {base(`,"fulfillmentMethod":"pickup","paymentStatus":"paid","soldAt":"2026-01-01T00:00:00Z"`), 400, "invalid_body", "", ""},
		} {
			t.Run(name, func(t *testing.T) {
				before := saleCountSales(t, saleOwner)
				key := saleKey()
				rec, body := doWrite(t, http.MethodPost, "/v1/sales", tok, key, tc.body)
				saleExpectError(t, rec.Code, body, tc.status, tc.code, tc.field)
				if saleCountSales(t, saleOwner) != before || saleAvailable(t, st.pants) != "10" {
					t.Fatal("un rechazo no debe registrar nada")
				}
				if saleKeyStored(t, saleOwner, key) {
					t.Fatal("un rechazo no debe guardar la clave")
				}
				if tc.orphanCusName != "" && countCustomers(t, saleOwner, tc.orphanCusName) != 0 {
					t.Fatal("un rechazo no debe crear el cliente")
				}
			})
		}
	})

	t.Run("sin clave", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/sales", tok, "", `{}`)
		saleExpectError(t, rec.Code, body, 400, "idempotency_key_required", "")
	})

	t.Run("aislamiento entre negocios", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		key := saleKey()
		payload := `{"items":[` + saleItem(st.catPants, st.pants, 1, "100") + `],"fulfillmentMethod":"pickup","paymentStatus":"paid","paymentMethod":"cash"}`
		rec, body := doWrite(t, http.MethodPost, "/v1/sales", tok, key, payload)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		id := saleObj(t, body["sale"])["id"].(string)
		if got := saleScalar(t, `select owner_id::text from public.sales where id = $1`, id); got != saleOwner {
			t.Fatalf("la venta quedó en la cuenta %s", got)
		}
		otherRec, _ := do(t, http.MethodGet, "/v1/sales/"+id, token(t, saleOther, nil))
		if otherRec.Code != http.StatusNotFound {
			t.Fatalf("otro negocio no debe ver la venta: %d", otherRec.Code)
		}
		// La misma clave en otra cuenta no repite la respuesta ajena.
		otherWrite, otherBody := doWrite(t, http.MethodPost, "/v1/sales", token(t, saleOther, nil), key, payload)
		if otherWrite.Header().Get("Idempotency-Replayed") != "" || otherWrite.Code != http.StatusUnprocessableEntity || errCode(otherBody) != "inventory_not_found" {
			t.Fatalf("esperaba 422 inventory_not_found sin repetir, obtuve %d %v", otherWrite.Code, otherBody)
		}
	})
}

func TestReplaceSale(t *testing.T) {
	seedSaleWrites(t)
	tok := token(t, saleOwner, nil)

	t.Run("corrige artículos y cliente y conserva el pago", func(t *testing.T) {
		old, next := newSaleStock(t, saleOwner), newSaleStock(t, saleOwner)
		ana, beto := saleCustomer(t, saleOwner, "Ana Corrección"), saleCustomer(t, saleOwner, "Beto Corrección")
		id := saleSQL(t, saleOwner, item(old.catPants, old.pants, line{2, 100}), ana, "pickup", "partial", "50", "0", "0")
		if saleAvailable(t, old.pants) != "8" {
			t.Fatal("la venta inicial debía descontar 2")
		}
		key := saleKey()
		payload := `{"items":[` + saleItem(next.catBlouses, next.blouses, 3, "80") + `],"customerId":"` + beto + `",
			"fulfillmentMethod":"delivery","deliveryCost":"25","deliveryCharge":"10","notes":" corregido "}`
		rec, body := doWrite(t, http.MethodPut, "/v1/sales/"+id, tok, key, payload)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		expectFields(t, "venta", saleObj(t, body["sale"]), map[string]any{
			"id": id, "customerId": beto, "customerName": "Beto Corrección", "pieces": 3.0,
			"merchandiseTotal": "240.00", "total": "250.00", "deliveryCost": "25.00", "deliveryCharge": "10.00",
			"estimatedMerchandiseCost": "300.00", "estimatedProfit": "-75.00",
			"paidAmount": "50.00", "balance": "200.00", "paymentStatus": "partial",
			"firstPaymentAmount": "50.00", "notes": "corregido", "fulfillmentMethod": "delivery",
		})
		if got := saleAvailable(t, old.pants) + "/" + saleAvailable(t, next.blouses); got != "10/7" {
			t.Fatalf("inventario %s; esperaba 10/7", got)
		}
		// Incluye también lo anterior: lote, compra, categoría y cliente.
		saleExpectAffected(t, body,
			[]string{next.catBlouses, old.catPants}, []string{old.pants, next.blouses},
			slices.Sorted(slices.Values([]string{old.bale, next.bale})), []string{ana, beto})
		affected := saleObj(t, body["affected"])
		expectFields(t, "lote anterior", byID(t, saleList(t, affected, "baleInventory"), old.pants), map[string]any{"availablePieces": 10.0})
		expectFields(t, "cliente anterior", byID(t, saleList(t, affected, "customers"), ana), map[string]any{"purchases": 0.0, "balance": "0.00"})
		expectFields(t, "cliente nuevo", byID(t, saleList(t, affected, "customers"), beto), map[string]any{"purchases": 1.0, "balance": "200.00"})

		history := saleScalar(t, `select count(*)::text from public.business_history where entity_id = $1 and action = 'order_corrected'`, id)
		again, _ := doWrite(t, http.MethodPut, "/v1/sales/"+id, tok, key, payload)
		if again.Code != http.StatusOK || again.Header().Get("Idempotency-Replayed") != "true" || !saleSameJSON(t, again.Body.String(), rec.Body.String()) {
			t.Fatalf("no repitió la respuesta: %d", again.Code)
		}
		if saleScalar(t, `select count(*)::text from public.business_history where entity_id = $1 and action = 'order_corrected'`, id) != history {
			t.Fatal("el reintento no debe agregar historial")
		}

		// Sin clave también se admite en PUT.
		noKey, _ := doWrite(t, http.MethodPut, "/v1/sales/"+id, tok, "", payload)
		if noKey.Code != http.StatusOK || noKey.Header().Get("Idempotency-Replayed") != "" {
			t.Fatalf("PUT sin clave: %d", noKey.Code)
		}
	})

	t.Run("cliente nuevo y fallo sin huérfano", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		id := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{1, 100}), "", "pickup", "paid", "", "0", "0")
		bad := `{"items":[` + saleItem(st.catPants, st.pants, 12, "100") + `],"newCustomer":{"name":"Huérfana PUT"},"fulfillmentMethod":"pickup"}`
		key := saleKey()
		rec, body := doWrite(t, http.MethodPut, "/v1/sales/"+id, tok, key, bad)
		if rec.Code != http.StatusConflict || errCode(body) != "insufficient_stock" || saleErrorDetails(body)["available"] != 10.0 {
			t.Fatalf("esperaba 409 insufficient_stock con available 10, obtuve %d %v", rec.Code, body)
		}
		if countCustomers(t, saleOwner, "Huérfana PUT") != 0 || saleAvailable(t, st.pants) != "9" || saleKeyStored(t, saleOwner, key) {
			t.Fatal("el rechazo no debe dejar cambios")
		}
		ok := strings.Replace(bad, `"quantity":12`, `"quantity":2`, 1)
		rec, body = doWrite(t, http.MethodPut, "/v1/sales/"+id, tok, saleKey(), ok)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		if countCustomers(t, saleOwner, "Huérfana PUT") != 1 || saleObj(t, body["sale"])["customerName"] != "Huérfana PUT" {
			t.Fatal("debía crear y asignar el cliente")
		}
		// Total 200 con 100 pagado: queda saldo con cliente.
		expectFields(t, "venta", saleObj(t, body["sale"]), map[string]any{"total": "200.00", "paidAmount": "100.00", "balance": "100.00", "paymentStatus": "partial"})
	})

	t.Run("rechazos", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		customer := saleCustomer(t, saleOwner, "Clienta PUT")
		id := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{2, 100}), customer, "pickup", "partial", "150", "0", "0")
		otherStock := newSaleStock(t, saleOther)
		otherID := saleSQL(t, saleOther, item(otherStock.catPants, otherStock.pants, line{1, 100}), "", "pickup", "paid", "", "0", "0")
		for name, tc := range map[string]struct {
			id, body    string
			status      int
			code, field string
			detailKey   string
			detailValue any
		}{
			"total menor que lo pagado":   {id, `{"items":[` + saleItem(st.catPants, st.pants, 1, "100") + `],"customerId":"` + customer + `","fulfillmentMethod":"pickup"}`, 409, "total_below_paid", "", "paidAmount", 150.0},
			"saldo sin cliente":           {id, `{"items":[` + saleItem(st.catPants, st.pants, 2, "100") + `],"fulfillmentMethod":"pickup"}`, 422, "customer_required", "", "", nil},
			"inventario insuficiente":     {id, `{"items":[` + saleItem(st.catPants, st.pants, 11, "100") + `],"customerId":"` + customer + `","fulfillmentMethod":"pickup"}`, 409, "insufficient_stock", "", "available", 10.0},
			"envío sin costo":             {id, `{"items":[` + saleItem(st.catPants, st.pants, 2, "100") + `],"customerId":"` + customer + `","fulfillmentMethod":"delivery"}`, 422, "delivery_cost_required", "deliveryCost", "", nil},
			"cliente y cliente nuevo":     {id, `{"items":[` + saleItem(st.catPants, st.pants, 2, "100") + `],"customerId":"` + customer + `","newCustomer":{"name":"X"},"fulfillmentMethod":"pickup"}`, 422, "customer_conflict", "newCustomer", "", nil},
			"venta de otro negocio":       {otherID, `{"items":[` + saleItem(st.catPants, st.pants, 2, "100") + `],"customerId":"` + customer + `","fulfillmentMethod":"pickup"}`, 404, "sale_not_found", "", "", nil},
			"campos de pago no admitidos": {id, `{"items":[` + saleItem(st.catPants, st.pants, 2, "100") + `],"fulfillmentMethod":"pickup","paymentStatus":"paid"}`, 400, "invalid_body", "", "", nil},
		} {
			t.Run(name, func(t *testing.T) {
				rec, body := doWrite(t, http.MethodPut, "/v1/sales/"+tc.id, tok, saleKey(), tc.body)
				saleExpectError(t, rec.Code, body, tc.status, tc.code, tc.field)
				if tc.detailKey != "" && saleErrorDetails(body)[tc.detailKey] != tc.detailValue {
					t.Fatalf("details inesperados: %v", body)
				}
				if saleAvailable(t, st.pants) != "8" || saleAvailable(t, otherStock.pants) != "9" {
					t.Fatal("un rechazo no debe mover inventario")
				}
				if got := saleScalar(t, `select total::text from public.sales where id = $1`, tc.id); tc.id == id && got != "200.00" {
					t.Fatalf("la venta cambió: total %s", got)
				}
			})
		}
	})

	t.Run("id inválido", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPut, "/v1/sales/no-es-uuid", tok, "", `{}`)
		saleExpectError(t, rec.Code, body, 400, "invalid_parameter", "")
	})
}

func TestPaySaleBalance(t *testing.T) {
	seedSaleWrites(t)
	tok := token(t, saleOwner, nil)

	t.Run("cobra el saldo de una venta parcial", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		customer := saleCustomer(t, saleOwner, "Clienta Cobro")
		id := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{3, 100}), customer, "pickup", "partial", "100", "0", "0")
		key := saleKey()
		payload := `{"amount":"200.00","method":"transfer"}`
		rec, body := doWrite(t, http.MethodPost, "/v1/sales/"+id+"/payments", tok, key, payload)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		sale := saleObj(t, body["sale"])
		expectFields(t, "venta", sale, map[string]any{
			"total": "300.00", "paidAmount": "300.00", "balance": "0.00", "paymentStatus": "paid",
			"firstPaymentAmount": "100.00", "firstPaymentMethod": "cash",
			"secondPaymentAmount": "200.00", "secondPaymentMethod": "transfer",
		})
		if sale["secondPaymentAt"] == nil || sale["lastPaymentAt"] != sale["secondPaymentAt"] {
			t.Fatalf("fechas de pago inesperadas: %v / %v", sale["secondPaymentAt"], sale["lastPaymentAt"])
		}
		saleExpectAffected(t, body, nil, nil, []string{st.bale}, []string{customer})
		affected := saleObj(t, body["affected"])
		expectFields(t, "compra", saleList(t, affected, "purchases")[0], map[string]any{"collectedAmount": "300.00"})
		expectFields(t, "cliente", saleList(t, affected, "customers")[0], map[string]any{"balance": "0.00"})

		again, _ := doWrite(t, http.MethodPost, "/v1/sales/"+id+"/payments", tok, key, payload)
		if again.Code != http.StatusCreated || again.Header().Get("Idempotency-Replayed") != "true" || !saleSameJSON(t, again.Body.String(), rec.Body.String()) {
			t.Fatalf("no repitió la respuesta: %d %s", again.Code, again.Body)
		}
		if got := saleScalar(t, `select paid_amount::text || '/' || second_payment_amount::text from public.sales where id = $1`, id); got != "300.00/200.00" {
			t.Fatalf("el reintento cobró de nuevo: %s", got)
		}
		// Ya pagada: otra acción (otra clave) se rechaza.
		paid, paidBody := doWrite(t, http.MethodPost, "/v1/sales/"+id+"/payments", tok, saleKey(), payload)
		saleExpectError(t, paid.Code, paidBody, 409, "sale_already_paid", "")
	})

	t.Run("cobra una venta pendiente como primer pago", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		customer := saleCustomer(t, saleOwner, "Clienta Pendiente")
		id := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{1, 100}), customer, "delivery", "pending", "", "20", "15.5")
		rec, body := doWrite(t, http.MethodPost, "/v1/sales/"+id+"/payments", tok, saleKey(), `{"amount":"115.5","method":"card"}`)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		expectFields(t, "venta", saleObj(t, body["sale"]), map[string]any{
			"total": "115.50", "paidAmount": "115.50", "balance": "0.00", "paymentStatus": "paid",
			"firstPaymentAmount": "115.50", "firstPaymentMethod": "card", "paymentMethod": "card",
			"secondPaymentAmount": "0.00", "secondPaymentMethod": nil,
		})
	})

	t.Run("saldo distinto es 409 y no cobra", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		customer := saleCustomer(t, saleOwner, "Clienta Saldo")
		id := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{3, 100}), customer, "pickup", "partial", "100", "0", "0")
		// Otro dispositivo corrigió el pedido: el saldo pasó de 200 a 300.
		saleAs(t, saleOwner, func(s *step) {
			s.exec(`select public.update_sale_order($1::uuid, $2::jsonb, $3::uuid, 'pickup', null, 0, 0)`,
				id, "["+item(st.catPants, st.pants, line{4, 100})+"]", customer)
		})
		key := saleKey()
		rec, body := doWrite(t, http.MethodPost, "/v1/sales/"+id+"/payments", tok, key, `{"amount":"200","method":"cash"}`)
		saleExpectError(t, rec.Code, body, 409, "balance_changed", "amount")
		if saleErrorDetails(body)["balance"] != "300.00" {
			t.Fatalf("details.balance inesperado: %v", body)
		}
		if got := saleScalar(t, `select paid_amount::text || '/' || payment_status from public.sales where id = $1`, id); got != "100.00/partial" {
			t.Fatalf("no debía cobrar: %s", got)
		}
		if saleKeyStored(t, saleOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
		// Con el saldo nuevo sí se cobra.
		ok, _ := doWrite(t, http.MethodPost, "/v1/sales/"+id+"/payments", tok, saleKey(), `{"amount":"300.00","method":"cash"}`)
		if ok.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", ok.Code, ok.Body)
		}
	})

	t.Run("dos dispositivos cobran a la vez", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		customer := saleCustomer(t, saleOwner, "Clienta Simultánea")
		id := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{1, 100}), customer, "pickup", "pending", "", "0", "0")
		var wg sync.WaitGroup
		codes := make([]int, 4)
		for i := range codes {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				rec, _ := doWrite(t, http.MethodPost, "/v1/sales/"+id+"/payments", tok, saleKey(), `{"amount":"100","method":"cash"}`)
				codes[i] = rec.Code
			}(i)
		}
		wg.Wait()
		created := 0
		for _, c := range codes {
			switch c {
			case http.StatusCreated:
				created++
			case http.StatusConflict:
			default:
				t.Fatalf("código inesperado: %v", codes)
			}
		}
		if created != 1 {
			t.Fatalf("debía cobrarse una sola vez: %v", codes)
		}
		if got := saleScalar(t, `select paid_amount::text || '/' || second_payment_amount::text from public.sales where id = $1`, id); got != "100.00/0.00" {
			t.Fatalf("cobro duplicado: %s", got)
		}
	})

	t.Run("rechazos", func(t *testing.T) {
		st := newSaleStock(t, saleOwner)
		customer := saleCustomer(t, saleOwner, "Clienta Rechazo Cobro")
		id := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{1, 100}), customer, "pickup", "pending", "", "0", "0")
		otherStock := newSaleStock(t, saleOther)
		otherCustomer := saleCustomer(t, saleOther, "Clienta Ajena Cobro")
		otherID := saleSQL(t, saleOther, item(otherStock.catPants, otherStock.pants, line{1, 100}), otherCustomer, "pickup", "pending", "", "0", "0")
		for name, tc := range map[string]struct {
			id, body    string
			status      int
			code, field string
		}{
			"tres decimales":        {id, `{"amount":"100.001","method":"cash"}`, 422, "invalid_amount", "amount"},
			"sin monto":             {id, `{"method":"cash"}`, 422, "invalid_amount", "amount"},
			"monto como número":     {id, `{"amount":100,"method":"cash"}`, 400, "invalid_body", ""},
			"método inválido":       {id, `{"amount":"100","method":"cheque"}`, 422, "invalid_payment_method", "method"},
			"sin método":            {id, `{"amount":"100"}`, 422, "invalid_payment_method", "method"},
			"venta de otro negocio": {otherID, `{"amount":"100","method":"cash"}`, 404, "sale_not_found", ""},
			"venta inexistente":     {missingID, `{"amount":"100","method":"cash"}`, 404, "sale_not_found", ""},
		} {
			t.Run(name, func(t *testing.T) {
				rec, body := doWrite(t, http.MethodPost, "/v1/sales/"+tc.id+"/payments", tok, saleKey(), tc.body)
				saleExpectError(t, rec.Code, body, tc.status, tc.code, tc.field)
			})
		}
		for _, sid := range []string{id, otherID} {
			if got := saleScalar(t, `select paid_amount::text from public.sales where id = $1`, sid); got != "0.00" {
				t.Fatalf("un rechazo no debe cobrar: %s", got)
			}
		}
		rec, body := doWrite(t, http.MethodPost, "/v1/sales/"+id+"/payments", tok, "", `{"amount":"100","method":"cash"}`)
		saleExpectError(t, rec.Code, body, 400, "idempotency_key_required", "")
	})
}

func TestSetSaleDeliveryStatus(t *testing.T) {
	seedSaleWrites(t)
	tok := token(t, saleOwner, nil)
	st := newSaleStock(t, saleOwner)
	customer := saleCustomer(t, saleOwner, "Clienta Entrega")
	paidPickup := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{1, 100}), "", "pickup", "paid", "", "0", "0")
	paidDelivery := saleSQL(t, saleOwner, item(st.catBlouses, st.blouses, line{1, 100}), customer, "delivery", "paid", "", "10", "0")
	unpaid := saleSQL(t, saleOwner, item(st.catPants, st.pants, line{1, 100}), customer, "pickup", "pending", "", "0", "0")
	otherStock := newSaleStock(t, saleOther)
	otherID := saleSQL(t, saleOther, item(otherStock.catPants, otherStock.pants, line{1, 100}), "", "pickup", "paid", "", "0", "0")

	t.Run("cambia el estado", func(t *testing.T) {
		key := saleKey()
		rec, body := doWrite(t, http.MethodPut, "/v1/sales/"+paidDelivery+"/delivery-status", tok, key, `{"deliveryStatus":"on_the_way"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		expectFields(t, "venta", saleObj(t, body["sale"]), map[string]any{"id": paidDelivery, "deliveryStatus": "on_the_way"})
		saleExpectAffected(t, body, nil, nil, nil, nil)
		again, _ := doWrite(t, http.MethodPut, "/v1/sales/"+paidDelivery+"/delivery-status", tok, key, `{"deliveryStatus":"on_the_way"}`)
		if again.Header().Get("Idempotency-Replayed") != "true" || !saleSameJSON(t, again.Body.String(), rec.Body.String()) {
			t.Fatal("no repitió la respuesta")
		}
		noKey, noKeyBody := doWrite(t, http.MethodPut, "/v1/sales/"+paidPickup+"/delivery-status", tok, "", `{"deliveryStatus":"delivered"}`)
		if noKey.Code != http.StatusOK || saleObj(t, noKeyBody["sale"])["deliveryStatus"] != "delivered" {
			t.Fatalf("PUT sin clave: %d %v", noKey.Code, noKeyBody)
		}
	})

	for name, tc := range map[string]struct {
		id, body    string
		status      int
		code, field string
	}{
		"retiro no pasa a En camino": {paidPickup, `{"deliveryStatus":"on_the_way"}`, 422, "invalid_delivery_transition", ""},
		"sin pago completo":          {unpaid, `{"deliveryStatus":"ready"}`, 409, "payment_required", ""},
		"estado inválido":            {paidPickup, `{"deliveryStatus":"lost"}`, 422, "invalid_delivery_status", "deliveryStatus"},
		"sin estado":                 {paidPickup, `{}`, 422, "invalid_delivery_status", "deliveryStatus"},
		"venta de otro negocio":      {otherID, `{"deliveryStatus":"ready"}`, 404, "sale_not_found", ""},
	} {
		t.Run(name, func(t *testing.T) {
			key := saleKey()
			rec, body := doWrite(t, http.MethodPut, "/v1/sales/"+tc.id+"/delivery-status", tok, key, tc.body)
			saleExpectError(t, rec.Code, body, tc.status, tc.code, tc.field)
			if saleKeyStored(t, saleOwner, key) {
				t.Fatal("un rechazo no debe guardar la clave")
			}
		})
	}
	if got := saleScalar(t, `select delivery_status from public.sales where id = $1`, otherID); got != "to_prepare" {
		t.Fatalf("la venta ajena cambió: %s", got)
	}
}

func TestReplaceCustomer(t *testing.T) {
	seedSaleWrites(t)
	tok := token(t, saleOwner, nil)
	st := newSaleStock(t, saleOwner)
	var id string
	saleAs(t, saleOwner, func(s *step) { id = s.customer("Cliente Original", "8888-0000", true) })
	saleSQL(t, saleOwner, item(st.catPants, st.pants, line{2, 100}), id, "pickup", "partial", "50", "0", "0")
	otherID := saleCustomer(t, saleOther, "Cliente Ajeno")

	t.Run("sustituye los datos y devuelve los totales", func(t *testing.T) {
		key := saleKey()
		payload := `{"name":"  Cliente   Editado ","phone":" 7777-1111 ","isPriority":false}`
		rec, body := doWrite(t, http.MethodPut, "/v1/customers/"+id, tok, key, payload)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		expectFields(t, "cliente", body, map[string]any{
			"id": id, "name": "Cliente Editado", "phone": "7777-1111", "priority": false,
			"purchases": 1.0, "totalSpent": "200.00", "balance": "150.00",
		})
		expectFields(t, "totales", saleObj(t, body["totals"]), map[string]any{
			"purchased": "200.00", "paid": "50.00", "balance": "150.00", "profit": "0.00",
		})
		again, _ := doWrite(t, http.MethodPut, "/v1/customers/"+id, tok, key, payload)
		if again.Header().Get("Idempotency-Replayed") != "true" || !saleSameJSON(t, again.Body.String(), rec.Body.String()) {
			t.Fatal("no repitió la respuesta")
		}
		// PUT sustituye todo: sin teléfono ni prioridad, quedan vacíos.
		rec, body = doWrite(t, http.MethodPut, "/v1/customers/"+id, tok, "", `{"name":"Cliente Editado"}`)
		if rec.Code != http.StatusOK || body["phone"] != "" || body["priority"] != false {
			t.Fatalf("esperaba teléfono vacío y sin prioridad: %d %v", rec.Code, body)
		}
		if got := saleScalar(t, `select coalesce(phone, 'NULL') from public.customers where id = $1`, id); got != "NULL" {
			t.Fatalf("el teléfono vacío debe guardarse como null: %s", got)
		}
	})

	for name, tc := range map[string]struct {
		id, body    string
		status      int
		code, field string
	}{
		"nombre vacío":        {id, `{"name":"   "}`, 422, "invalid_customer", "name"},
		"teléfono largo":      {id, `{"name":"X","phone":"` + strings.Repeat("9", 31) + `"}`, 422, "invalid_customer", "phone"},
		"campo desconocido":   {id, `{"name":"X","notes":"y"}`, 400, "invalid_body", ""},
		"cliente ajeno":       {otherID, `{"name":"Robado"}`, 404, "not_found", ""},
		"cliente inexistente": {missingID, `{"name":"Nadie"}`, 404, "not_found", ""},
	} {
		t.Run(name, func(t *testing.T) {
			key := saleKey()
			rec, body := doWrite(t, http.MethodPut, "/v1/customers/"+tc.id, tok, key, tc.body)
			saleExpectError(t, rec.Code, body, tc.status, tc.code, tc.field)
			if saleKeyStored(t, saleOwner, key) {
				t.Fatal("un rechazo no debe guardar la clave")
			}
		})
	}
	if got := saleScalar(t, `select name from public.customers where id = $1`, otherID); got != "Cliente Ajeno" {
		t.Fatalf("el cliente ajeno cambió: %s", got)
	}
}

func TestSaleWritesRequireActiveAccount(t *testing.T) {
	seedSaleWrites(t)
	tok := token(t, saleSuspended, nil)
	for _, tc := range []struct{ method, path, body string }{
		{http.MethodPost, "/v1/sales", `{}`},
		{http.MethodPut, "/v1/sales/" + missingID, `{}`},
		{http.MethodPost, "/v1/sales/" + missingID + "/payments", `{}`},
		{http.MethodPut, "/v1/sales/" + missingID + "/delivery-status", `{}`},
		{http.MethodPut, "/v1/customers/" + missingID, `{}`},
	} {
		rec, body := doWrite(t, tc.method, tc.path, tok, saleKey(), tc.body)
		if rec.Code != http.StatusForbidden || errCode(body) != "account_inactive" {
			t.Fatalf("%s %s: esperaba 403 account_inactive, obtuve %d %v", tc.method, tc.path, rec.Code, body)
		}
	}
}
