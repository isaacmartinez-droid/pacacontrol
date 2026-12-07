package httpapi_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
)

// Cuentas propias de estas pruebas, para no alterar los conteos de api_test.go.
const (
	listOwnerA    = "a1a1a1a1-0000-4000-8000-00000000000a"
	listOwnerB    = "b2b2b2b2-0000-4000-8000-00000000000b"
	listSuspended = "c3c3c3c3-0000-4000-8000-00000000000c"
	missingID     = "d4d4d4d4-0000-4000-8000-00000000000d"
)

// listData guarda los ids creados con las funciones SQL reales.
type listData struct {
	bale1, bale2, bale3        string // A: 01-sep, 10-sep, 05-sep (archivada)
	inv1Pants, inv1Blouses     string
	inv2Pants, inv2Shirts      string
	inv3Shorts                 string
	ana, beto, carla, pct, dor string // clientes de A
	s1, s2, s3, s4, s5, s6     string // ventas de A
	e1, e2, e3, e4             string // gastos de A
	baleB, customerB, saleB    string
	expenseB                   string
}

var (
	listOnce sync.Once
	listFx   listData
	listErr  error
)

func fixtures(t *testing.T) listData {
	t.Helper()
	listOnce.Do(func() { listErr = createListFixtures(context.Background()) })
	if listErr != nil {
		t.Fatalf("no se pudieron crear los datos de prueba: %v", listErr)
	}
	return listFx
}

func createListFixtures(ctx context.Context) error {
	if _, err := database.Pool.Exec(ctx, `insert into auth.users (id, raw_user_meta_data) values
		($1, '{"display_name":"Listas A"}'), ($2, '{"display_name":"Listas B"}'), ($3, '{"display_name":"Suspendida"}')`,
		listOwnerA, listOwnerB, listSuspended); err != nil {
		return err
	}
	// La suspendida conserva el estado con que nacen las cuentas.
	if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id = any($1::uuid[])`,
		[]string{listOwnerA, listOwnerB}); err != nil {
		return err
	}
	f := &listFx
	err := database.AsUser(ctx, listOwnerA, db.ReadWrite, func(tx pgx.Tx) error {
		s := &step{ctx: ctx, tx: tx}
		s.exec(`select public.complete_business_onboarding('Tienda Listas A', 'manual', 'batches', false, 'both',
			array['pickup','delivery'], array['Pantalones'], 'Pruebas de listas')`)
		f.bale1 = s.bale("2026-09-01", "1000", "50", "500",
			`[{"name":"Pantalones","quantity":10,"damagedPieces":1,"damageReason":"Manchas","priceLevel":"economic"},
			  {"name":"Blusas","quantity":5,"damagedPieces":0,"priceLevel":"custom","customRecommendedPrice":80}]`,
			`[{"concept":"Bolsas","amount":25.5}]`)
		f.bale2 = s.bale("2026-09-10", "600", "0", "0",
			`[{"name":"Pantalones","quantity":6,"damagedPieces":0,"priceLevel":"economic"},
			  {"name":"Camisas","quantity":4,"damagedPieces":0,"priceLevel":"standard"}]`, `[]`)
		f.bale3 = s.bale("2026-09-05", "100", "0", "0",
			`[{"name":"Shorts","quantity":2,"damagedPieces":0,"priceLevel":"economic"}]`, `[]`)
		f.inv1Pants, f.inv1Blouses = s.inventory(f.bale1, "Pantalones"), s.inventory(f.bale1, "Blusas")
		f.inv2Pants, f.inv2Shirts = s.inventory(f.bale2, "Pantalones"), s.inventory(f.bale2, "Camisas")
		f.inv3Shorts = s.inventory(f.bale3, "Shorts")

		f.ana = s.customer("Ana", "", true)
		f.beto = s.customer("Beto", "8888-1234", false)
		f.carla = s.customer("Carla", "", false)
		f.pct = s.customer("50% Off", "", false)
		f.dor = s.customer("Dora_x", "", false)

		f.s1 = s.sale(item(s.category(f.inv1Pants), f.inv1Pants, line{2, 100}), "cash", f.ana, "pickup", "2026-09-02T15:00:00Z", "paid", "", "0", "0")
		f.s2 = s.sale(item(s.category(f.inv1Blouses), f.inv1Blouses, line{1, 90})+","+item(s.category(f.inv2Shirts), f.inv2Shirts, line{1, 110}),
			"transfer", f.beto, "pickup", "2026-09-03T15:00:00Z", "partial", "100", "0", "0")
		// Misma hora que s2: el id desempata.
		f.s3 = s.sale(item(s.category(f.inv2Pants), f.inv2Pants, line{3, 50}), "cash", "", "pickup", "2026-09-03T15:00:00Z", "paid", "", "0", "0")
		f.s4 = s.sale(item(s.category(f.inv1Pants), f.inv1Pants, line{1, 100}), "cash", f.ana, "delivery", "2026-09-04T15:00:00Z", "pending", "", "30", "40")
		f.s5 = s.sale(item(s.category(f.inv2Pants), f.inv2Pants, line{1, 55}, line{1, 45}), "cash", f.carla, "pickup", "2026-09-05T15:00:00Z", "partial", "40", "0", "0")
		s.exec(`select public.complete_sale_payment($1::uuid, 'transfer')`, f.s5)
		f.s6 = s.sale(item(s.category(f.inv3Shorts), f.inv3Shorts, line{1, 70}), "cash", f.carla, "pickup", "2026-09-06T15:00:00Z", "paid", "", "0", "0")

		f.e1 = s.expense("Flete local", "40", "2026-09-02", "transport", f.bale1, "cash")
		f.e2 = s.expense("Bolsas", "50", "2026-09-15", "supplies", "", "")
		f.e3 = s.expense("Luz", "70", "2026-10-01", "utilities", "", "transfer")
		f.e4 = s.expense("Cinta", "10", "2026-09-15", "supplies", "", "cash")

		s.exec(`select public.set_bale_archived($1::uuid, true, 'Liquidada')`, f.bale3)
		return s.err
	})
	if err != nil {
		return fmt.Errorf("negocio A: %w", err)
	}
	err = database.AsUser(ctx, listOwnerB, db.ReadWrite, func(tx pgx.Tx) error {
		s := &step{ctx: ctx, tx: tx}
		s.exec(`select public.complete_business_onboarding('Tienda Listas B', 'manual', 'batches', false, 'both',
			array['pickup'], array['Pantalones'], null)`)
		f.baleB = s.bale("2026-09-20", "300", "0", "0", `[{"name":"Pantalones","quantity":3,"damagedPieces":0,"priceLevel":"economic"}]`, `[]`)
		inv := s.inventory(f.baleB, "Pantalones")
		f.customerB = s.customer("Clienta de B", "", false)
		f.saleB = s.sale(item(s.category(inv), inv, line{1, 100}), "cash", f.customerB, "pickup", "2026-09-21T15:00:00Z", "paid", "", "0", "0")
		f.expenseB = s.expense("Gasto de B", "20", "2026-09-21", "other", f.baleB, "cash")
		return s.err
	})
	if err != nil {
		return fmt.Errorf("negocio B: %w", err)
	}
	// Preferencias de A con valores que la normalización debe corregir; B
	// queda sin fila para recibir los valores predeterminados.
	if _, err := database.Pool.Exec(ctx, `update public.business_settings set
		dashboard_kpis = array['collected','collected','receivables'],
		dashboard_period = 'week', default_delivery_cost = 25.5,
		default_pricing_rules = '{"economicFactor":0.01,"standardFactor":1.3,"roundingStep":7}',
		pricing_rule_templates = '[{"id":"","name":"  Mayoreo  ","rules":{}},{"id":"rule-1","name":"Duplicada"}]'
		where owner_id = $1`, listOwnerA); err != nil {
		return err
	}
	_, err = database.Pool.Exec(ctx, `delete from public.business_settings where owner_id = $1`, listOwnerB)
	return err
}

// step encadena operaciones SQL y conserva el primer error.
type step struct {
	ctx context.Context
	tx  pgx.Tx
	err error
}

func (s *step) exec(sql string, args ...any) {
	if s.err == nil {
		_, s.err = s.tx.Exec(s.ctx, sql, args...)
		if s.err != nil {
			s.err = fmt.Errorf("%s: %w", strings.Fields(sql)[1], s.err)
		}
	}
}

func (s *step) scalar(sql string, args ...any) string {
	var v string
	if s.err == nil {
		if err := s.tx.QueryRow(s.ctx, sql, args...).Scan(&v); err != nil {
			s.err = fmt.Errorf("%s: %w", sql, err)
		}
	}
	return v
}

func (s *step) bale(date, cost, transport, profit, entries, other string) string {
	return s.scalar(`select id::text from public.create_bale_with_expense_details(
		$1::date, $2::numeric, $3::numeric, $4::numeric, $5::jsonb, $6::jsonb)`, date, cost, transport, profit, entries, other)
}

func (s *step) inventory(bale, category string) string {
	return s.scalar(`select bi.id::text from public.bale_inventory bi join public.categories c on c.id = bi.category_id
		where bi.bale_id = $1::uuid and c.name = $2`, bale, category)
}

func (s *step) category(inventory string) string {
	return s.scalar(`select category_id::text from public.bale_inventory where id = $1::uuid`, inventory)
}

func (s *step) customer(name, phone string, priority bool) string {
	return s.scalar(`insert into public.customers (name, phone, is_priority) values ($1, nullif($2, ''), $3) returning id::text`, name, phone, priority)
}

func (s *step) sale(items, method, customer, fulfillment, soldAt, status, paid, deliveryCost, deliveryCharge string) string {
	return s.scalar(`select id::text from public.register_sale_with_items($1::jsonb, $2, nullif($3, '')::uuid, $4,
		$5::timestamptz, null, $6, nullif($7, '')::numeric, $8::numeric, $9::numeric)`,
		"["+items+"]", method, customer, fulfillment, soldAt, status, paid, deliveryCost, deliveryCharge)
}

func (s *step) expense(concept, amount, date, category, bale, method string) string {
	return s.scalar(`insert into public.expenses (concept, amount, expense_date, category, bale_id, payment_method)
		values ($1, $2::numeric, $3::date, $4, nullif($5, '')::uuid, coalesce(nullif($6, ''), 'unknown')) returning id::text`,
		concept, amount, date, category, bale, method)
}

type line struct {
	quantity int
	price    int
}

func item(category, inventory string, lines ...line) string {
	var parts []string
	for _, l := range lines {
		parts = append(parts, fmt.Sprintf(`{"quantity":%d,"unit_price":%d}`, l.quantity, l.price))
	}
	return fmt.Sprintf(`{"category_id":%q,"bale_inventory_id":%q,"price_lines":[%s]}`, category, inventory, strings.Join(parts, ","))
}

// ---- utilidades de aserción ----

func getOK(t *testing.T, owner, path string) map[string]any {
	t.Helper()
	rec, body := do(t, http.MethodGet, path, token(t, owner, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s: status %d: %s", path, rec.Code, rec.Body)
	}
	return body
}

func items(t *testing.T, body map[string]any) []map[string]any {
	t.Helper()
	raw, ok := body["items"].([]any)
	if !ok {
		t.Fatalf("items debe ser un arreglo (no null): %v", body)
	}
	out := make([]map[string]any, len(raw))
	for i, v := range raw {
		out[i] = v.(map[string]any)
	}
	return out
}

func ids(list []map[string]any) []string {
	out := make([]string, len(list))
	for i, v := range list {
		out[i] = v["id"].(string)
	}
	return out
}

func byID(t *testing.T, list []map[string]any, id string) map[string]any {
	t.Helper()
	for _, v := range list {
		if v["id"] == id {
			return v
		}
	}
	t.Fatalf("no aparece %s", id)
	return nil
}

func expectFields(t *testing.T, label string, got map[string]any, want map[string]any) {
	t.Helper()
	for k, w := range want {
		if !reflect.DeepEqual(got[k], w) {
			t.Errorf("%s.%s = %#v, esperaba %#v", label, k, got[k], w)
		}
	}
}

func expectIDs(t *testing.T, label string, got []string, want ...string) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Fatalf("%s: obtuve %v, esperaba %v", label, got, want)
	}
}

func expectError(t *testing.T, owner, path string, status int, code string) {
	t.Helper()
	rec, body := do(t, http.MethodGet, path, token(t, owner, nil))
	if rec.Code != status {
		t.Fatalf("GET %s: esperaba %d, obtuve %d: %s", path, status, rec.Code, rec.Body)
	}
	e, _ := body["error"].(map[string]any)
	if e == nil || e["code"] != code || e["message"] == "" {
		t.Fatalf("GET %s: cuerpo de error inesperado: %s", path, rec.Body)
	}
}

// pageThrough recorre todas las páginas y falla si hay duplicados o si una
// página intermedia viene incompleta. Devuelve los ids y el número de páginas.
func pageThrough(t *testing.T, owner, path string, limit int) ([]string, int) {
	t.Helper()
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	var all []string
	cursor := ""
	for pages := 1; pages <= 50; pages++ {
		p := fmt.Sprintf("%s%slimit=%d", path, sep, limit)
		if cursor != "" {
			p += "&cursor=" + url.QueryEscape(cursor)
		}
		body := getOK(t, owner, p)
		page := ids(items(t, body))
		if len(page) > limit {
			t.Fatalf("%s: página %d con %d elementos", path, pages, len(page))
		}
		for _, id := range page {
			if slices.Contains(all, id) {
				t.Fatalf("%s: %s se repite en la página %d", path, id, pages)
			}
		}
		all = append(all, page...)
		next, _ := body["nextCursor"].(string)
		if body["nextCursor"] == nil {
			return all, pages
		}
		if len(page) != limit {
			t.Fatalf("%s: página %d incompleta (%d) pero con cursor", path, pages, len(page))
		}
		cursor = next
	}
	t.Fatalf("%s: demasiadas páginas", path)
	return nil, 0
}

// checkPagination compara el recorrido paginado con una sola página grande.
func checkPagination(t *testing.T, owner, path string, limit int) []string {
	t.Helper()
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	full := getOK(t, owner, path+sep+"limit=100")
	if full["nextCursor"] != nil {
		t.Fatalf("%s: una página de 100 no debería tener cursor", path)
	}
	want := ids(items(t, full))
	got, pages := pageThrough(t, owner, path, limit)
	if pages < 2 {
		t.Fatalf("%s: esperaba 2 o más páginas con limit=%d, hubo %d", path, limit, pages)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("%s: la paginación no coincide con la lista completa\n paginada: %v\n completa: %v", path, got, want)
	}
	return want
}

var moneyRe = regexp.MustCompile(`^-?\d+\.\d{2}$`)

func expectMoneyFields(t *testing.T, label string, v map[string]any, fields ...string) {
	t.Helper()
	for _, f := range fields {
		s, ok := v[f].(string)
		if !ok || !moneyRe.MatchString(s) {
			t.Errorf("%s.%s no es dinero en texto: %#v", label, f, v[f])
		}
	}
}

// ---- ventas ----

func TestListSalesShapeAndOrder(t *testing.T) {
	f := fixtures(t)
	list := items(t, getOK(t, listOwnerA, "/v1/sales?limit=100"))
	tieFirst, tieSecond := f.s2, f.s3
	if tieSecond < tieFirst {
		tieFirst, tieSecond = tieSecond, tieFirst
	}
	expectIDs(t, "orden soldAt desc, id asc", ids(list), f.s6, f.s5, f.s4, tieFirst, tieSecond, f.s1)

	for _, s := range list {
		expectMoneyFields(t, "venta", s, "total", "merchandiseTotal", "deliveryCost", "deliveryCharge",
			"estimatedMerchandiseCost", "estimatedProfit", "paidAmount", "balance", "firstPaymentAmount", "secondPaymentAmount")
		for _, it := range s["items"].([]any) {
			expectMoneyFields(t, "artículo", it.(map[string]any), "unitPrice", "referenceUnitCost", "recommendedUnitPrice")
		}
	}

	s2 := byID(t, list, f.s2)
	expectFields(t, "s2", s2, map[string]any{
		"customerId": f.beto, "customerName": "Beto", "pieces": 2.0, "total": "200.00", "merchandiseTotal": "200.00",
		"paidAmount": "100.00", "balance": "100.00", "paymentStatus": "partial", "paymentMethod": "transfer",
		"firstPaymentAmount": "100.00", "firstPaymentMethod": "transfer", "isArchived": false, "hasArchivedInventory": false,
		"fulfillmentMethod": "pickup", "deliveryStatus": "to_prepare", "notes": "", "soldAt": "2026-09-03T15:00:00Z",
		"additionalPayments": []any{}, "secondPaymentMethod": nil, "secondPaymentAt": nil,
	})
	s2Items := s2["items"].([]any)
	if len(s2Items) != 2 {
		t.Fatalf("s2 debe tener dos artículos: %v", s2Items)
	}
	blouse, shirt := s2Items[0].(map[string]any), s2Items[1].(map[string]any)
	expectFields(t, "s2.items[0]", blouse, map[string]any{
		"categoryName": "Blusas", "baleId": f.bale1, "baleInventoryId": f.inv1Blouses, "quantity": 1.0,
		"unitPrice": "90.00", "baleIsArchived": false,
	})
	expectFields(t, "s2.items[1]", shirt, map[string]any{"categoryName": "Camisas", "baleId": f.bale2, "unitPrice": "110.00"})
	if !strings.HasSuffix(blouse["id"].(string), ":"+f.inv1Blouses) {
		t.Errorf("id de artículo inesperado: %v", blouse["id"])
	}
	// baleCodes sigue el orden de la base (como PostgREST), no el de items.
	if codes := s2["baleCodes"].([]any); len(codes) != 2 || !slices.Contains(codes, blouse["baleCode"]) || !slices.Contains(codes, shirt["baleCode"]) || codes[0] == codes[1] {
		t.Errorf("baleCodes inesperados: %v", codes)
	}

	expectFields(t, "s3", byID(t, list, f.s3), map[string]any{
		"customerId": nil, "customerName": "Venta de mostrador", "pieces": 3.0, "balance": "0.00",
	})

	s4 := byID(t, list, f.s4)
	expectFields(t, "s4", s4, map[string]any{
		"fulfillmentMethod": "delivery", "deliveryCost": "30.00", "deliveryCharge": "40.00", "total": "140.00",
		"merchandiseTotal": "100.00", "paidAmount": "0.00", "balance": "140.00", "paymentStatus": "pending",
		"firstPaymentMethod": nil, "firstPaymentAt": nil, "lastPaymentAt": "2026-09-04T15:00:00Z",
	})
	// estimatedProfit = total - costo estimado - costo del delivery.
	var cost string
	if err := database.Pool.QueryRow(context.Background(),
		`select (total - estimated_merchandise_cost - delivery_cost)::numeric(12,2)::text from public.sales where id = $1`, f.s4).Scan(&cost); err != nil {
		t.Fatal(err)
	}
	if s4["estimatedProfit"] != cost {
		t.Errorf("s4.estimatedProfit = %v, esperaba %s", s4["estimatedProfit"], cost)
	}

	s5 := byID(t, list, f.s5)
	expectFields(t, "s5", s5, map[string]any{
		"pieces": 2.0, "total": "100.00", "paidAmount": "100.00", "balance": "0.00", "paymentStatus": "paid",
		"firstPaymentAmount": "40.00", "secondPaymentAmount": "60.00", "secondPaymentMethod": "transfer",
	})
	if s5["secondPaymentAt"] == nil || s5["lastPaymentAt"] != s5["secondPaymentAt"] {
		t.Errorf("s5.lastPaymentAt debe ser el segundo pago: %v / %v", s5["lastPaymentAt"], s5["secondPaymentAt"])
	}
	if its := s5["items"].([]any); its[0].(map[string]any)["unitPrice"] != "45.00" {
		t.Errorf("los artículos deben ir por categoría y precio: %v", its)
	}

	expectFields(t, "s6", byID(t, list, f.s6), map[string]any{"isArchived": true, "hasArchivedInventory": true})
}

func TestListSalesFilters(t *testing.T) {
	f := fixtures(t)
	sorted := func(path string) []string {
		got := ids(items(t, getOK(t, listOwnerA, path)))
		slices.Sort(got)
		return got
	}
	want := func(v ...string) []string { slices.Sort(v); return v }
	expectIDs(t, "baleId", sorted("/v1/sales?baleId="+f.bale1), want(f.s1, f.s2, f.s4)...)
	expectIDs(t, "customerId", sorted("/v1/sales?customerId="+f.ana), want(f.s1, f.s4)...)
	expectIDs(t, "archived=true", sorted("/v1/sales?archived=true"), f.s6)
	expectIDs(t, "archived=false", sorted("/v1/sales?archived=false"), want(f.s1, f.s2, f.s3, f.s4, f.s5)...)
	expectIDs(t, "baleId de otro negocio", sorted("/v1/sales?baleId="+f.baleB))
}

func TestSalesPagination(t *testing.T) {
	fixtures(t)
	for _, limit := range []int{1, 2, 4} {
		checkPagination(t, listOwnerA, "/v1/sales", limit)
	}
	checkPagination(t, listOwnerA, "/v1/sales?archived=false", 2)
	if body := getOK(t, listOwnerA, "/v1/sales"); len(items(t, body)) != 6 || body["nextCursor"] != nil {
		t.Fatalf("con el límite por defecto (30) todo cabe en una página: %v", body["nextCursor"])
	}
}

func TestGetSale(t *testing.T) {
	f := fixtures(t)
	list := items(t, getOK(t, listOwnerA, "/v1/sales?limit=100"))
	for _, id := range []string{f.s2, f.s4, f.s6} {
		got := getOK(t, listOwnerA, "/v1/sales/"+id)
		if !reflect.DeepEqual(got, byID(t, list, id)) {
			t.Errorf("el detalle de %s no coincide con la lista:\n%v\n%v", id, got, byID(t, list, id))
		}
	}
	expectError(t, listOwnerA, "/v1/sales/"+f.saleB, http.StatusNotFound, "not_found")
	expectError(t, listOwnerA, "/v1/sales/"+missingID, http.StatusNotFound, "not_found")
	expectError(t, listOwnerA, "/v1/sales/no-es-uuid", http.StatusBadRequest, "invalid_parameter")
	// Control: B sí ve su venta.
	if got := getOK(t, listOwnerB, "/v1/sales/"+f.saleB); got["id"] != f.saleB {
		t.Fatalf("B debería ver su venta: %v", got)
	}
}

// ---- compras ----

func TestListPurchases(t *testing.T) {
	f := fixtures(t)
	body := getOK(t, listOwnerA, "/v1/purchases")
	list := items(t, body)
	expectIDs(t, "orden purchaseDate desc", ids(list), f.bale2, f.bale3, f.bale1)
	expectFields(t, "counts", body, map[string]any{"counts": map[string]any{"active": 2.0, "archived": 1.0}, "nextCursor": nil})

	b1 := byID(t, list, f.bale1)
	expectMoneyFields(t, "compra", b1, "purchaseCost", "acquisitionTransport", "otherExpenses", "currentRevenue",
		"collectedAmount", "targetProfitAmount", "estimatedUnitCost", "baseRecommendedPrice")
	expectFields(t, "bale1", b1, map[string]any{
		"purchaseDate": "2026-09-01", "purchaseCost": "1000.00", "acquisitionTransport": "50.00", "otherExpenses": "25.50",
		"receivedPieces": 15.0, "damagedPieces": 1.0, "soldPieces": 4.0, "availablePieces": 10.0,
		// 200 (s1) + 90 (s2) + 100 (s4); cobrado: 200 + 90 * 100/200 + 0.
		"currentRevenue": "390.00", "collectedAmount": "245.00", "targetProfitAmount": "500.00",
		// 1075.50 / 14 vendibles; base = techo((1075.50 + 500) / 14 / 5) * 5.
		"estimatedUnitCost": "76.82", "baseRecommendedPrice": "115.00",
		"status": "En venta", "isArchived": false, "archivedAt": nil, "archivedReason": "", "notes": "",
	})
	expectFields(t, "bale2", byID(t, list, f.bale2), map[string]any{
		// 110 (s2) + 150 (s3) + 100 (s5); cobrado: 55 + 150 + 100.
		"currentRevenue": "360.00", "collectedAmount": "305.00", "estimatedUnitCost": "60.00", "baseRecommendedPrice": "60.00",
	})
	b3 := byID(t, list, f.bale3)
	expectFields(t, "bale3", b3, map[string]any{"status": "En archivo", "isArchived": true, "archivedReason": "Liquidada"})
	if b3["archivedAt"] == nil {
		t.Error("bale3 debe tener archivedAt")
	}

	expectIDs(t, "archived=true", ids(items(t, getOK(t, listOwnerA, "/v1/purchases?archived=true"))), f.bale3)
	expectIDs(t, "archived=false", ids(items(t, getOK(t, listOwnerA, "/v1/purchases?archived=false"))), f.bale2, f.bale1)
	checkPagination(t, listOwnerA, "/v1/purchases", 1)
	checkPagination(t, listOwnerA, "/v1/purchases", 2)

	// Una lista vacía es [] y no null.
	empty := getOK(t, listOwnerB, "/v1/purchases?archived=true")
	if len(items(t, empty)) != 0 {
		t.Fatalf("B no tiene compras archivadas: %v", empty)
	}
}

func TestGetPurchase(t *testing.T) {
	f := fixtures(t)
	d := getOK(t, listOwnerA, "/v1/purchases/"+f.bale1)
	expectFields(t, "detalle", d, map[string]any{"id": f.bale1, "currentRevenue": "390.00", "status": "En venta"})
	expectFields(t, "financials", d["financials"].(map[string]any), map[string]any{
		"investment": "1075.50", "operatingExpenses": "40.00", "revenue": "390.00", "collected": "245.00",
		"pending": "145.00", "target": "1615.50", "investmentRemaining": "830.50", "targetRemaining": "1225.50",
		"cashResult": "-870.50", "result": "-725.50",
		// result + 6 pantalones * 115 + 4 blusas * 80 (personalizado).
		"projectedProfit": "284.50", "requiredAveragePrice": "122.55",
	})
	inv := d["inventory"].([]any)
	if len(inv) != 2 {
		t.Fatalf("bale1 tiene dos lotes: %v", inv)
	}
	for _, v := range inv {
		line := v.(map[string]any)
		expectMoneyFields(t, "lote", line, "customRecommendedPrice", "targetProfitAmount", "estimatedUnitCost", "baseRecommendedPrice", "recommendedUnitPrice")
		switch line["id"] {
		case f.inv1Pants:
			expectFields(t, "pantalones", line, map[string]any{"categoryName": "Pantalones", "receivedPieces": 10.0, "damagedPieces": 1.0,
				"soldPieces": 3.0, "availablePieces": 6.0, "priceLevel": "economic", "recommendedUnitPrice": "115.00", "isActive": true})
		case f.inv1Blouses:
			expectFields(t, "blusas", line, map[string]any{"priceLevel": "custom", "customRecommendedPrice": "80.00", "recommendedUnitPrice": "80.00"})
		default:
			t.Errorf("lote ajeno a bale1: %v", line)
		}
	}
	other := d["otherExpenseItems"].([]any)
	if len(other) != 1 {
		t.Fatalf("otros gastos: %v", other)
	}
	expectFields(t, "otro gasto", other[0].(map[string]any), map[string]any{"baleId": f.bale1, "concept": "Bolsas", "amount": "25.50", "sortOrder": 0.0})

	archived := getOK(t, listOwnerA, "/v1/purchases/"+f.bale3)
	expectFields(t, "bale3", archived, map[string]any{"isArchived": true})
	if line := archived["inventory"].([]any)[0].(map[string]any); line["isActive"] != false {
		t.Errorf("un lote de compra archivada no está activo: %v", line)
	}

	expectError(t, listOwnerA, "/v1/purchases/"+f.baleB, http.StatusNotFound, "not_found")
	expectError(t, listOwnerA, "/v1/purchases/"+missingID, http.StatusNotFound, "not_found")
	expectError(t, listOwnerA, "/v1/purchases/123", http.StatusBadRequest, "invalid_parameter")
	if got := getOK(t, listOwnerB, "/v1/purchases/"+f.baleB); got["id"] != f.baleB {
		t.Fatalf("B debería ver su compra: %v", got)
	}
}

// ---- clientes ----

func TestListCustomers(t *testing.T) {
	f := fixtures(t)
	body := getOK(t, listOwnerA, "/v1/customers")
	list := items(t, body)
	if len(list) != 5 {
		t.Fatalf("A tiene 5 clientes: %v", ids(list))
	}
	expectFields(t, "counts", body, map[string]any{"counts": map[string]any{"all": 5.0, "pending": 2.0, "priority": 1.0}})
	expectFields(t, "ana", byID(t, list, f.ana), map[string]any{
		"name": "Ana", "phone": "", "priority": true, "purchases": 2.0, "totalSpent": "340.00", "balance": "140.00",
	})
	expectFields(t, "beto", byID(t, list, f.beto), map[string]any{"phone": "8888-1234", "balance": "100.00", "purchases": 1.0})
	expectFields(t, "dora", byID(t, list, f.dor), map[string]any{"purchases": 0.0, "totalSpent": "0.00", "balance": "0.00"})

	search := func(q string) []string {
		got := ids(items(t, getOK(t, listOwnerA, "/v1/customers?q="+url.QueryEscape(q))))
		slices.Sort(got)
		return got
	}
	expectIDs(t, "q=ANA (sin mayúsculas)", search("ANA"), f.ana)
	expectIDs(t, "q=1234 (teléfono)", search("1234"), f.beto)
	expectIDs(t, "q=50% (% es texto)", search("50%"), f.pct)
	expectIDs(t, "q=_ (_ es texto)", search("_"), f.dor)
	expectIDs(t, "q sin resultados", search("zzz"))

	pending := ids(items(t, getOK(t, listOwnerA, "/v1/customers?filter=pending")))
	slices.Sort(pending)
	want := []string{f.ana, f.beto}
	slices.Sort(want)
	expectIDs(t, "filter=pending", pending, want...)
	expectIDs(t, "filter=priority", ids(items(t, getOK(t, listOwnerA, "/v1/customers?filter=priority"))), f.ana)
	// counts no dependen de q ni de filter.
	expectFields(t, "counts con q", getOK(t, listOwnerA, "/v1/customers?q=zzz&filter=priority"),
		map[string]any{"counts": map[string]any{"all": 5.0, "pending": 2.0, "priority": 1.0}})

	checkPagination(t, listOwnerA, "/v1/customers", 2)
	checkPagination(t, listOwnerA, "/v1/customers?filter=pending", 1)
	expectError(t, listOwnerA, "/v1/customers?filter=deudores", http.StatusBadRequest, "invalid_parameter")
	expectError(t, listOwnerA, "/v1/customers?q="+strings.Repeat("a", 121), http.StatusBadRequest, "invalid_parameter")
}

func TestGetCustomer(t *testing.T) {
	f := fixtures(t)
	c := getOK(t, listOwnerA, "/v1/customers/"+f.ana)
	expectFields(t, "ana", c, map[string]any{"id": f.ana, "name": "Ana", "balance": "140.00", "totalSpent": "340.00"})
	var profit string
	if err := database.Pool.QueryRow(context.Background(), `select sum(total - estimated_merchandise_cost - delivery_cost)::numeric(12,2)::text
		from public.sales where customer_id = $1`, f.ana).Scan(&profit); err != nil {
		t.Fatal(err)
	}
	expectFields(t, "ana.totals", c["totals"].(map[string]any), map[string]any{
		"purchased": "340.00", "paid": "200.00", "balance": "140.00", "profit": profit,
	})
	expectFields(t, "dora.totals", getOK(t, listOwnerA, "/v1/customers/"+f.dor)["totals"].(map[string]any), map[string]any{
		"purchased": "0.00", "paid": "0.00", "balance": "0.00", "profit": "0.00",
	})
	expectError(t, listOwnerA, "/v1/customers/"+f.customerB, http.StatusNotFound, "not_found")
	expectError(t, listOwnerA, "/v1/customers/"+missingID, http.StatusNotFound, "not_found")
	if got := getOK(t, listOwnerB, "/v1/customers/"+f.customerB); got["name"] != "Clienta de B" {
		t.Fatalf("B debería ver su cliente: %v", got)
	}
}

// ---- gastos ----

func TestListExpenses(t *testing.T) {
	f := fixtures(t)
	list := items(t, getOK(t, listOwnerA, "/v1/expenses"))
	tieFirst, tieSecond := f.e2, f.e4
	if tieSecond < tieFirst {
		tieFirst, tieSecond = tieSecond, tieFirst
	}
	expectIDs(t, "orden expenseDate desc, id asc", ids(list), f.e3, tieFirst, tieSecond, f.e1)
	expectFields(t, "e1", byID(t, list, f.e1), map[string]any{
		"concept": "Flete local", "category": "transport", "paymentMethod": "cash", "notes": "",
		"baleId": f.bale1, "expenseDate": "2026-09-02", "amount": "40.00",
	})
	expectFields(t, "e2", byID(t, list, f.e2), map[string]any{"paymentMethod": "unknown", "baleId": nil})

	month := ids(items(t, getOK(t, listOwnerA, "/v1/expenses?month=2026-09")))
	expectIDs(t, "month=2026-09", month, tieFirst, tieSecond, f.e1)
	expectIDs(t, "month=2026-10", ids(items(t, getOK(t, listOwnerA, "/v1/expenses?month=2026-10"))), f.e3)
	expectIDs(t, "baleId", ids(items(t, getOK(t, listOwnerA, "/v1/expenses?baleId="+f.bale1))), f.e1)
	checkPagination(t, listOwnerA, "/v1/expenses", 1)
	checkPagination(t, listOwnerA, "/v1/expenses?month=2026-09", 2)
	for _, bad := range []string{"2026-13", "2026-9", "septiembre", "2026-09-01"} {
		expectError(t, listOwnerA, "/v1/expenses?month="+bad, http.StatusBadRequest, "invalid_parameter")
	}
}

// ---- inventario ----

func TestGetInventory(t *testing.T) {
	f := fixtures(t)
	body := getOK(t, listOwnerA, "/v1/inventory")
	// bale1: 6 + 4; bale2: 1 + 3. La compra archivada no cuenta.
	if body["totalAvailablePieces"] != 14.0 {
		t.Errorf("totalAvailablePieces = %v", body["totalAvailablePieces"])
	}
	var pants map[string]any
	for _, v := range body["categories"].([]any) {
		c := v.(map[string]any)
		expectMoneyFields(t, "precios", c["prices"].(map[string]any), "economic", "standard", "premium")
		if c["name"] == "Pantalones" {
			pants = c
		}
	}
	if pants == nil {
		t.Fatal("falta la categoría Pantalones")
	}
	expectFields(t, "pantalones", pants, map[string]any{
		"receivedPieces": 16.0, "availablePieces": 7.0,
		"prices": map[string]any{"economic": "0.00", "standard": "0.00", "premium": "0.00"},
	})
	lots := body["baleInventory"].([]any)
	var lotIDs []string
	for _, v := range lots {
		l := v.(map[string]any)
		lotIDs = append(lotIDs, l["id"].(string))
		if l["isActive"] != true || l["availablePieces"].(float64) <= 0 {
			t.Errorf("solo lotes activos con existencias: %v", l)
		}
	}
	slices.Sort(lotIDs)
	want := []string{f.inv1Pants, f.inv1Blouses, f.inv2Pants, f.inv2Shirts}
	slices.Sort(want)
	expectIDs(t, "lotes vendibles", lotIDs, want...)
	expectFields(t, "camisas", byID(t, mapsOf(lots), f.inv2Shirts), map[string]any{
		"priceLevel": "standard", "baseRecommendedPrice": "60.00", "recommendedUnitPrice": "75.00", "availablePieces": 3.0,
	})

	// Aislamiento: B solo ve su lote.
	b := getOK(t, listOwnerB, "/v1/inventory")
	if lots := b["baleInventory"].([]any); len(lots) != 1 || lots[0].(map[string]any)["baleId"] != f.baleB {
		t.Fatalf("B debería ver solo su lote: %v", lots)
	}
}

func mapsOf(v []any) []map[string]any {
	out := make([]map[string]any, len(v))
	for i, x := range v {
		out[i] = x.(map[string]any)
	}
	return out
}

// ---- configuración ----

func TestGetSettings(t *testing.T) {
	fixtures(t)
	a := getOK(t, listOwnerA, "/v1/settings")
	st := a["settings"].(map[string]any)
	expectFields(t, "settings A", st, map[string]any{
		"dashboardKpis": []any{"collected", "receivables"}, "dashboardPeriod": "week",
		"defaultPaymentMethod": "cash", "defaultPaymentStatus": "paid", "defaultTargetProfitAmount": "0.00",
		"defaultDeliveryCost": "25.50", "defaultDeliveryCharge": "0.00", "warnBelowRecommended": true,
		"pricingRuleTemplates": []any{map[string]any{"id": "rule-1", "name": "Mayoreo", "rules": defaultRulesJSON()}},
	})
	rules := defaultRulesJSON()
	rules["standardFactor"] = 1.3
	expectFields(t, "settings A", st, map[string]any{"defaultPricingRules": rules})
	expectFields(t, "perfil A", a["businessProfile"].(map[string]any), map[string]any{
		"ownerId": listOwnerA, "businessName": "Tienda Listas A", "activityDescription": "Pruebas de listas",
		"templateKey": "manual", "inventoryMode": "batches", "salesMode": "both", "tracksVariants": false,
		"fulfillmentMethods": []any{"pickup", "delivery"}, "onboardingStatus": "completed",
		"vocabulary": map[string]any{"purchaseSingular": "Compra", "purchasePlural": "Compras",
			"inventoryUnitSingular": "Producto", "inventoryUnitPlural": "Productos"},
	})

	// B no tiene fila de preferencias: valores predeterminados.
	b := getOK(t, listOwnerB, "/v1/settings")
	expectFields(t, "settings B", b["settings"].(map[string]any), map[string]any{
		"dashboardKpis": []any{"netResult", "collected", "baleInvestment", "availablePieces"}, "dashboardPeriod": "month",
		"defaultDeliveryCost": "0.00", "defaultPricingRules": defaultRulesJSON(), "pricingRuleTemplates": []any{},
	})
	if p := b["businessProfile"].(map[string]any); p["ownerId"] != listOwnerB || p["businessName"] != "Tienda Listas B" {
		t.Fatalf("B debe ver solo su perfil: %v", p)
	}
}

func defaultRulesJSON() map[string]any {
	return map[string]any{
		"economicFactor": 1.0, "standardFactor": 1.2, "premiumFactor": 1.5, "specialFactor": 2.0,
		"roundingStep": 5.0, "minimumPrice": 0.0, "maximumPrice": 0.0, "estimatedDamagePercent": 0.0,
		"liquidationDiscountPercent": 20.0, "wholesaleDiscountPercent": 15.0, "wholesaleMinQuantity": 6.0,
	}
}

// ---- aislamiento, errores y cuentas suspendidas ----

func TestListsIsolateBusinesses(t *testing.T) {
	f := fixtures(t)
	cases := []struct {
		path string
		ofB  string
	}{
		{"/v1/sales?limit=100", f.saleB},
		{"/v1/purchases?limit=100", f.baleB},
		{"/v1/customers?limit=100", f.customerB},
		{"/v1/expenses?limit=100", f.expenseB},
	}
	for _, c := range cases {
		a := ids(items(t, getOK(t, listOwnerA, c.path)))
		if len(a) == 0 || slices.Contains(a, c.ofB) {
			t.Errorf("%s: A no debe ver filas de B (%v)", c.path, a)
		}
		// Control: B sí ve las suyas, y solo las suyas.
		expectIDs(t, c.path+" de B", ids(items(t, getOK(t, listOwnerB, c.path))), c.ofB)
	}
}

func TestListsRejectBadParameters(t *testing.T) {
	f := fixtures(t)
	salesCursor := getOK(t, listOwnerA, "/v1/sales?limit=1")["nextCursor"].(string)
	forged := base64.RawURLEncoding.EncodeToString([]byte(`["sales","x","2026-09-01T00:00:00Z","` + f.s1 + `"]`))
	badTime, _ := json.Marshal([]string{"sales", "", "ayer", f.s1})
	cursors := []string{
		"/v1/sales?cursor=%25%25%25",
		"/v1/sales?cursor=no-es-un-cursor",
		"/v1/sales?cursor=" + forged, // huella de filtros alterada
		"/v1/sales?cursor=" + base64.RawURLEncoding.EncodeToString(badTime),
		"/v1/sales?cursor=" + strings.Repeat("A", 513),
		"/v1/purchases?cursor=" + salesCursor,           // cursor de otra ruta
		"/v1/sales?archived=true&cursor=" + salesCursor, // cursor con otros filtros
		"/v1/customers?cursor=" + salesCursor,
		"/v1/expenses?cursor=" + salesCursor,
	}
	for _, p := range cursors {
		expectError(t, listOwnerA, p, http.StatusBadRequest, "invalid_cursor")
	}
	params := []string{
		"/v1/sales?limit=0",
		"/v1/sales?limit=101",
		"/v1/sales?limit=diez",
		"/v1/purchases?limit=-1",
		"/v1/sales?baleId=123",
		"/v1/sales?customerId=abc",
		"/v1/sales?archived=si",
		"/v1/purchases?archived=1",
		"/v1/expenses?baleId=nada",
		"/v1/customers/zz",
	}
	for _, p := range params {
		expectError(t, listOwnerA, p, http.StatusBadRequest, "invalid_parameter")
	}
	// El mismo cursor sí funciona con su ruta y sus filtros.
	getOK(t, listOwnerA, "/v1/sales?limit=1&cursor="+salesCursor)
}

func TestListsRequireActiveAccount(t *testing.T) {
	fixtures(t)
	for _, p := range []string{
		"/v1/settings", "/v1/sales", "/v1/sales/" + missingID, "/v1/customers", "/v1/customers/" + missingID,
		"/v1/purchases", "/v1/purchases/" + missingID, "/v1/inventory", "/v1/expenses",
	} {
		expectError(t, listSuspended, p, http.StatusForbidden, "account_inactive")
	}
}
