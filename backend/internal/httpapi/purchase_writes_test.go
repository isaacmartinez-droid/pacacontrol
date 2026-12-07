package httpapi_test

import (
	"context"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
)

// Cuentas propias de las escrituras de compras, gastos y caja.
const (
	purchaseOwner     = "9b0c9b0c-0000-4000-8000-000000000001"
	purchaseOther     = "9b0c9b0c-0000-4000-8000-000000000002"
	purchaseSuspended = "9b0c9b0c-0000-4000-8000-000000000003"
	purchaseMissing   = "9b0c9b0c-0000-4000-8000-0000000000ff"
)

var purchaseSeedOnce sync.Once

func purchaseSeed(t *testing.T) {
	t.Helper()
	purchaseSeedOnce.Do(func() {
		ctx := context.Background()
		if _, err := database.Pool.Exec(ctx, `insert into auth.users (id) values ($1), ($2), ($3)`,
			purchaseOwner, purchaseOther, purchaseSuspended); err != nil {
			t.Fatal(err)
		}
		if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id in ($1, $2)`,
			purchaseOwner, purchaseOther); err != nil {
			t.Fatal(err)
		}
	})
}

// purchaseKey da claves de idempotencia únicas para estas pruebas.
func purchaseKey(n int) string { return fmt.Sprintf("9b0c9b0c-1111-4000-8000-%012d", n) }

func purchaseCount(t *testing.T, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := database.Pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func purchaseKeyStored(t *testing.T, owner, key string) bool {
	t.Helper()
	return purchaseCount(t, `select count(*) from public.api_idempotency_keys where owner_id = $1 and key = $2`, owner, key) > 0
}

// purchaseExpectError comprueba estado, código y, si se pide, el campo.
func purchaseExpectError(t *testing.T, rec interface{ Result() *http.Response }, body map[string]any, status int, code, field string) {
	t.Helper()
	got := rec.Result().StatusCode
	e, _ := body["error"].(map[string]any)
	if got != status || errCode(body) != code || (field != "" && e["field"] != field) {
		t.Fatalf("esperaba %d %s (campo %q), obtuve %d %v", status, code, field, got, body)
	}
}

func purchaseMap(t *testing.T, v any) map[string]any {
	t.Helper()
	m, ok := v.(map[string]any)
	if !ok {
		t.Fatalf("esperaba un objeto: %v", v)
	}
	return m
}

func purchaseList(t *testing.T, v any) []map[string]any {
	t.Helper()
	list, ok := v.([]any)
	if !ok {
		t.Fatalf("esperaba una lista: %v", v)
	}
	return mapsOf(list)
}

// purchaseLineByCategory busca un lote por el nombre de su categoría.
func purchaseLineByCategory(t *testing.T, lines []map[string]any, name string) map[string]any {
	t.Helper()
	for _, l := range lines {
		if l["categoryName"] == name {
			return l
		}
	}
	t.Fatalf("no hay lote de %s en %v", name, lines)
	return nil
}

const purchaseCreateBody = `{"purchaseDate":"2026-09-01","purchaseCost":"1000","transportCost":"50","targetProfitAmount":"500",
	"otherExpenseItems":[{"concept":"  Bolsas   de tela ","amount":"25.50"}],
	"categoryEntries":[
	  {"name":" Pantalones ","quantity":10,"damagedPieces":1,"damageReason":" Manchas ","priceLevel":"economic"},
	  {"name":"Blusas","quantity":5,"priceLevel":"custom","customRecommendedPrice":"80.25"}]}`

// purchaseCreate registra una compra por la API y devuelve el resultado.
func purchaseCreate(t *testing.T, owner, key, body string) map[string]any {
	t.Helper()
	rec, out := doWrite(t, http.MethodPost, "/v1/purchases", token(t, owner, nil), key, body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("no se creó la compra: %d %s", rec.Code, rec.Body)
	}
	return out
}

func TestCreatePurchase(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseOwner, nil)

	t.Run("crea la compra con sus lotes, daños y otros gastos", func(t *testing.T) {
		out := purchaseCreate(t, purchaseOwner, purchaseKey(1), purchaseCreateBody)
		p := purchaseMap(t, out["purchase"])
		id, _ := p["id"].(string)
		expectFields(t, "compra", p, map[string]any{
			"purchaseDate": "2026-09-01", "purchaseCost": "1000.00", "acquisitionTransport": "50.00",
			"otherExpenses": "25.50", "targetProfitAmount": "500.00", "receivedPieces": 15.0, "soldPieces": 0.0,
			"damagedPieces": 1.0, "availablePieces": 14.0, "isArchived": false, "status": "En venta",
			// 1075.50 / 14 vendibles; techo((1075.50 + 500) / (14 * 5)) * 5.
			"estimatedUnitCost": "76.82", "baseRecommendedPrice": "115.00", "currentRevenue": "0.00",
		})
		expectFields(t, "finanzas", purchaseMap(t, p["financials"]), map[string]any{
			"investment": "1075.50", "operatingExpenses": "0.00", "revenue": "0.00", "collected": "0.00",
			"target": "1575.50", "investmentRemaining": "1075.50", "targetRemaining": "1575.50",
			"cashResult": "-1075.50", "result": "-1075.50",
		})
		lines := purchaseList(t, p["inventory"])
		if len(lines) != 2 {
			t.Fatalf("la compra tiene dos lotes: %v", lines)
		}
		expectFields(t, "pantalones", purchaseLineByCategory(t, lines, "Pantalones"), map[string]any{
			"receivedPieces": 10.0, "damagedPieces": 1.0, "availablePieces": 9.0, "priceLevel": "economic", "isActive": true,
		})
		expectFields(t, "blusas", purchaseLineByCategory(t, lines, "Blusas"), map[string]any{
			"receivedPieces": 5.0, "availablePieces": 5.0, "priceLevel": "custom",
			"customRecommendedPrice": "80.25", "recommendedUnitPrice": "80.25",
		})
		other := purchaseList(t, p["otherExpenseItems"])
		if len(other) != 1 {
			t.Fatalf("otros gastos: %v", other)
		}
		expectFields(t, "otro gasto", other[0], map[string]any{"concept": "Bolsas de tela", "amount": "25.50", "sortOrder": 0.0})

		// Los jsonb llevaron el decimal exacto.
		if n := purchaseCount(t, `select count(*) from public.bale_inventory where bale_id = $1 and custom_recommended_price = 80.25`, id); n != 1 {
			t.Fatal("el precio personalizado no se guardó exacto")
		}
		if n := purchaseCount(t, `select count(*) from public.damaged_products d join public.bale_inventory bi on bi.id = d.bale_inventory_id
			where bi.bale_id = $1 and d.quantity = 1 and d.reason = 'Manchas'`, id); n != 1 {
			t.Fatal("falta el daño inicial")
		}

		// La compra devuelta es la misma que entrega GET /v1/purchases/{id}.
		if got := getOK(t, purchaseOwner, "/v1/purchases/"+id); !reflect.DeepEqual(got, p) {
			t.Fatalf("la respuesta no coincide con GET:\n%v\n%v", p, got)
		}

		a := purchaseMap(t, out["affected"])
		if purchases := purchaseList(t, a["purchases"]); len(purchases) != 1 || purchases[0]["id"] != id {
			t.Fatalf("affected.purchases: %v", a["purchases"])
		}
		if len(purchaseList(t, a["baleInventory"])) != 2 || len(purchaseList(t, a["customers"])) != 0 {
			t.Fatalf("affected inesperado: %v", a)
		}
		var names []string
		for _, c := range purchaseList(t, a["categories"]) {
			names = append(names, c["name"].(string))
		}
		if strings.Join(names, ",") != "Blusas,Pantalones" {
			t.Fatalf("affected.categories: %v", names)
		}
	})

	t.Run("reintento con la misma clave no duplica", func(t *testing.T) {
		body := strings.Replace(purchaseCreateBody, "2026-09-01", "2026-08-01", 1)
		first := purchaseCreate(t, purchaseOwner, purchaseKey(2), body)
		rec, second := doWrite(t, http.MethodPost, "/v1/purchases", tok, purchaseKey(2), body)
		if rec.Code != http.StatusCreated || rec.Header().Get("Idempotency-Replayed") != "true" {
			t.Fatalf("esperaba la respuesta repetida: %d %q", rec.Code, rec.Header().Get("Idempotency-Replayed"))
		}
		if !reflect.DeepEqual(first, second) {
			t.Fatal("la repetición debe ser idéntica")
		}
		if n := purchaseCount(t, `select count(*) from public.bales where owner_id = $1 and purchase_date = '2026-08-01'`, purchaseOwner); n != 1 {
			t.Fatalf("hay %d compras; debía haber 1", n)
		}
	})

	t.Run("un rechazo no guarda la clave", func(t *testing.T) {
		key := purchaseKey(3)
		body := strings.Replace(purchaseCreateBody, `"damageReason":" Manchas ",`, "", 1)
		rec, out := doWrite(t, http.MethodPost, "/v1/purchases", tok, key, body)
		purchaseExpectError(t, rec, out, 422, "invalid_damage", "categoryEntries[0].damageReason")
		if purchaseKeyStored(t, purchaseOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
	})

	t.Run("error de la base traducido", func(t *testing.T) {
		key := purchaseKey(4)
		body := strings.Replace(purchaseCreateBody, `[{"concept":"  Bolsas   de tela ","amount":"25.50"}]`,
			`[{"concept":"A","amount":"9999999999"},{"concept":"B","amount":"9999999999"}]`, 1)
		rec, out := doWrite(t, http.MethodPost, "/v1/purchases", tok, key, body)
		purchaseExpectError(t, rec, out, 422, "invalid_other_expenses", "")
		if purchaseKeyStored(t, purchaseOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
	})

	entry := func(fields string) string {
		return `{"purchaseDate":"2026-09-01","purchaseCost":"100","categoryEntries":[` + fields + `]}`
	}
	for name, tc := range map[string]struct {
		body, code, field string
		status            int
	}{
		"más de dos decimales":     {strings.Replace(purchaseCreateBody, `"1000"`, `"10.555"`, 1), "invalid_amount", "purchaseCost", 422},
		"monto negativo":           {strings.Replace(purchaseCreateBody, `"50"`, `"-5"`, 1), "invalid_amount", "transportCost", 422},
		"monto como número":        {strings.Replace(purchaseCreateBody, `"1000"`, `1000`, 1), "invalid_body", "", 400},
		"costo cero":               {strings.Replace(purchaseCreateBody, `"1000"`, `"0"`, 1), "invalid_purchase_costs", "purchaseCost", 422},
		"sin fecha":                {strings.Replace(purchaseCreateBody, `"purchaseDate":"2026-09-01",`, "", 1), "invalid_purchase_costs", "purchaseDate", 422},
		"sin categorías":           {`{"purchaseDate":"2026-09-01","purchaseCost":"100","categoryEntries":[]}`, "invalid_categories", "categoryEntries", 422},
		"categoría repetida":       {entry(`{"name":"Gorras","quantity":1,"priceLevel":"economic"},{"name":" gorras","quantity":1,"priceLevel":"economic"}`), "invalid_categories", "categoryEntries[1].name", 422},
		"cantidad decimal":         {entry(`{"name":"Gorras","quantity":1.5,"priceLevel":"economic"}`), "invalid_quantity", "categoryEntries[0].quantity", 422},
		"cantidad como texto":      {entry(`{"name":"Gorras","quantity":"2","priceLevel":"economic"}`), "invalid_quantity", "categoryEntries[0].quantity", 422},
		"daños mayores":            {entry(`{"name":"Gorras","quantity":1,"damagedPieces":2,"damageReason":"x","priceLevel":"economic"}`), "invalid_damage", "categoryEntries[0].damagedPieces", 422},
		"nivel inválido":           {entry(`{"name":"Gorras","quantity":1,"priceLevel":"vip"}`), "invalid_price_level", "categoryEntries[0].priceLevel", 422},
		"personalizado sin precio": {entry(`{"name":"Gorras","quantity":1,"priceLevel":"custom"}`), "invalid_custom_price", "categoryEntries[0].customRecommendedPrice", 422},
		"precio sin personalizado": {entry(`{"name":"Gorras","quantity":1,"priceLevel":"economic","customRecommendedPrice":"10"}`), "invalid_custom_price", "categoryEntries[0].customRecommendedPrice", 422},
		"otro gasto en cero":       {strings.Replace(purchaseCreateBody, `"25.50"`, `"0"`, 1), "invalid_other_expenses", "otherExpenseItems[0].amount", 422},
		"campo desconocido":        {strings.Replace(purchaseCreateBody, `"purchaseCost"`, `"ownerId":"x","purchaseCost"`, 1), "invalid_body", "", 400},
	} {
		t.Run(name, func(t *testing.T) {
			rec, out := doWrite(t, http.MethodPost, "/v1/purchases", tok, purchaseKey(5), tc.body)
			purchaseExpectError(t, rec, out, tc.status, tc.code, tc.field)
		})
	}

	t.Run("sin clave", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPost, "/v1/purchases", tok, "", purchaseCreateBody)
		purchaseExpectError(t, rec, out, 400, "idempotency_key_required", "")
	})
}

// purchaseFixture crea una compra por la API y devuelve su id y sus lotes.
func purchaseFixture(t *testing.T, owner string, key int, date string) (string, map[string]string) {
	t.Helper()
	out := purchaseCreate(t, owner, purchaseKey(key), strings.Replace(purchaseCreateBody, "2026-09-01", date, 1))
	p := purchaseMap(t, out["purchase"])
	lines := map[string]string{}
	for _, l := range purchaseList(t, p["inventory"]) {
		lines[l["categoryName"].(string)] = l["id"].(string)
	}
	return p["id"].(string), lines
}

func purchaseReplaceBody(lines map[string]string, pantalones int, extra string) string {
	return fmt.Sprintf(`{"purchaseDate":"2026-07-02","purchaseCost":"1200","transportCost":"0","targetProfitAmount":"100",
		"notes":" Revisada ",%s"inventoryLines":[
		  {"id":%q,"receivedPieces":%d,"priceLevel":"economic"},
		  {"id":%q,"receivedPieces":5,"priceLevel":"standard","customRecommendedPrice":"0"}]}`,
		extra, lines["Pantalones"], pantalones, lines["Blusas"])
}

func purchaseHistory(t *testing.T, id, action string) int {
	t.Helper()
	return purchaseCount(t, `select count(*) from public.business_history where entity_id = $1 and action = $2`, id, action)
}

func TestReplacePurchase(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseOwner, nil)
	id, lines := purchaseFixture(t, purchaseOwner, 100, "2026-07-01")
	path := "/v1/purchases/" + id

	t.Run("corrige costos, lotes y otros gastos", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPut, path, tok, "", purchaseReplaceBody(lines, 12, `"otherExpenseItems":[],`))
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		p := purchaseMap(t, out["purchase"])
		expectFields(t, "compra", p, map[string]any{
			"purchaseDate": "2026-07-02", "purchaseCost": "1200.00", "acquisitionTransport": "0.00", "otherExpenses": "0.00",
			"targetProfitAmount": "100.00", "notes": "Revisada", "receivedPieces": 17.0, "damagedPieces": 1.0, "availablePieces": 16.0,
			// 1200 / 16; techo(1300 / 80) * 5.
			"estimatedUnitCost": "75.00", "baseRecommendedPrice": "85.00",
		})
		expectFields(t, "finanzas", purchaseMap(t, p["financials"]), map[string]any{"investment": "1200.00", "target": "1300.00", "result": "-1200.00"})
		if len(purchaseList(t, p["otherExpenseItems"])) != 0 {
			t.Fatal("una lista vacía quita el desglose")
		}
		expectFields(t, "blusas", purchaseLineByCategory(t, purchaseList(t, p["inventory"]), "Blusas"),
			map[string]any{"priceLevel": "standard", "customRecommendedPrice": "0.00"})
		if got := getOK(t, purchaseOwner, path); !reflect.DeepEqual(got, p) {
			t.Fatal("la respuesta no coincide con GET")
		}
		if a := purchaseMap(t, out["affected"]); len(purchaseList(t, a["baleInventory"])) != 2 || len(purchaseList(t, a["categories"])) != 2 {
			t.Fatalf("affected inesperado: %v", a)
		}
		if n := purchaseHistory(t, id, "purchase_corrected"); n != 1 {
			t.Fatalf("historial: %d", n)
		}
	})

	t.Run("sin otherExpenseItems conserva el desglose", func(t *testing.T) {
		doWrite(t, http.MethodPut, path, tok, "", purchaseReplaceBody(lines, 12, `"otherExpenseItems":[{"concept":"Flete","amount":"10.10"}],`))
		rec, out := doWrite(t, http.MethodPut, path, tok, "", purchaseReplaceBody(lines, 12, `"otherExpenseItems":null,`))
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		p := purchaseMap(t, out["purchase"])
		if p["otherExpenses"] != "10.10" || len(purchaseList(t, p["otherExpenseItems"])) != 1 {
			t.Fatalf("debía conservar el desglose: %v", p)
		}
	})

	t.Run("reintento con clave no repite el historial", func(t *testing.T) {
		before := purchaseHistory(t, id, "purchase_corrected")
		body := purchaseReplaceBody(lines, 13, "")
		a, b1 := doWrite(t, http.MethodPut, path, tok, purchaseKey(101), body)
		b, b2 := doWrite(t, http.MethodPut, path, tok, purchaseKey(101), body)
		if a.Code != 200 || b.Code != 200 || b.Header().Get("Idempotency-Replayed") != "true" || !reflect.DeepEqual(b1, b2) {
			t.Fatalf("esperaba la respuesta repetida: %d %d", a.Code, b.Code)
		}
		if n := purchaseHistory(t, id, "purchase_corrected"); n != before+1 {
			t.Fatalf("historial: %d, antes %d", n, before)
		}
	})

	t.Run("no puede quedar por debajo de lo vendido o dañado", func(t *testing.T) {
		ctx := context.Background()
		err := database.AsUser(ctx, purchaseOwner, db.ReadWrite, func(tx pgx.Tx) error {
			s := &step{ctx: ctx, tx: tx}
			s.sale(item(s.category(lines["Pantalones"]), lines["Pantalones"], line{3, 100}), "cash", "", "pickup", "2026-07-03T15:00:00Z", "paid", "", "0", "0")
			return s.err
		})
		if err != nil {
			t.Fatal(err)
		}
		key := purchaseKey(102)
		rec, out := doWrite(t, http.MethodPut, path, tok, key, purchaseReplaceBody(lines, 3, ""))
		purchaseExpectError(t, rec, out, 409, "quantity_below_committed", "")
		// 3 vendidas + 1 dañada.
		if d := purchaseMap(t, purchaseMap(t, out["error"])["details"]); d["committed"] != 4.0 {
			t.Fatalf("details: %v", d)
		}
		if purchaseKeyStored(t, purchaseOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
	})

	t.Run("lotes incompletos", func(t *testing.T) {
		body := fmt.Sprintf(`{"purchaseDate":"2026-07-02","purchaseCost":"1200","transportCost":"0","targetProfitAmount":"0",
			"inventoryLines":[{"id":%q,"receivedPieces":12,"priceLevel":"economic"}]}`, lines["Pantalones"])
		rec, out := doWrite(t, http.MethodPut, path, tok, "", body)
		purchaseExpectError(t, rec, out, 422, "purchase_lines_mismatch", "")
	})

	t.Run("desglose descuadrado", func(t *testing.T) {
		// Simula un total agregado que no coincide con su desglose.
		ctx := context.Background()
		if _, err := database.Pool.Exec(ctx, `update public.bale_other_expense_items set amount = amount + 1 where bale_id = $1`, id); err != nil {
			t.Fatal(err)
		}
		rec, out := doWrite(t, http.MethodPut, path, tok, "", purchaseReplaceBody(lines, 12, ""))
		purchaseExpectError(t, rec, out, 409, "expense_breakdown_required", "")
		if _, err := database.Pool.Exec(ctx, `update public.bale_other_expense_items set amount = amount - 1 where bale_id = $1`, id); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("validaciones", func(t *testing.T) {
		for name, tc := range map[string]struct{ body, code, field string }{
			"sin transporte":   {strings.Replace(purchaseReplaceBody(lines, 12, ""), `"transportCost":"0",`, "", 1), "invalid_purchase_costs", "transportCost"},
			"notas largas":     {strings.Replace(purchaseReplaceBody(lines, 12, ""), " Revisada ", strings.Repeat("n", 1001), 1), "invalid_notes", "notes"},
			"lote repetido":    {strings.Replace(purchaseReplaceBody(lines, 12, ""), lines["Blusas"], lines["Pantalones"], 1), "purchase_lines_mismatch", "inventoryLines[1].id"},
			"cantidad en cero": {purchaseReplaceBody(lines, 0, ""), "invalid_quantity", "inventoryLines[0].receivedPieces"},
		} {
			t.Run(name, func(t *testing.T) {
				rec, out := doWrite(t, http.MethodPut, path, tok, "", tc.body)
				purchaseExpectError(t, rec, out, 422, tc.code, tc.field)
			})
		}
	})

	t.Run("compra archivada", func(t *testing.T) {
		archivedID, archivedLines := purchaseFixture(t, purchaseOwner, 103, "2026-06-01")
		if rec, _ := doWrite(t, http.MethodPut, "/v1/purchases/"+archivedID+"/archive", tok, "", `{"archived":true}`); rec.Code != 200 {
			t.Fatalf("no se archivó: %d", rec.Code)
		}
		rec, out := doWrite(t, http.MethodPut, "/v1/purchases/"+archivedID, tok, "", purchaseReplaceBody(archivedLines, 12, ""))
		purchaseExpectError(t, rec, out, 409, "purchase_archived", "")
	})

	t.Run("compra de otro negocio o inexistente", func(t *testing.T) {
		otherID, otherLines := purchaseFixture(t, purchaseOther, 104, "2026-06-01")
		rec, out := doWrite(t, http.MethodPut, "/v1/purchases/"+otherID, tok, "", purchaseReplaceBody(otherLines, 12, ""))
		purchaseExpectError(t, rec, out, 404, "purchase_not_found", "")
		rec, out = doWrite(t, http.MethodPut, "/v1/purchases/"+purchaseMissing, tok, "", purchaseReplaceBody(lines, 12, ""))
		purchaseExpectError(t, rec, out, 404, "purchase_not_found", "")
		rec, out = doWrite(t, http.MethodPut, "/v1/purchases/123", tok, "", purchaseReplaceBody(lines, 12, ""))
		purchaseExpectError(t, rec, out, 400, "invalid_parameter", "")
		// La compra de B quedó intacta.
		if got := getOK(t, purchaseOther, "/v1/purchases/"+otherID); got["purchaseCost"] != "1000.00" || got["purchaseDate"] != "2026-06-01" {
			t.Fatalf("la compra de B cambió: %v", got)
		}
	})
}

func TestSetPurchaseArchived(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseOwner, nil)
	id, _ := purchaseFixture(t, purchaseOwner, 200, "2026-05-01")
	path := "/v1/purchases/" + id + "/archive"

	rec, out := doWrite(t, http.MethodPut, path, tok, purchaseKey(201), `{"archived":true,"reason":" Liquidada "}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	p := purchaseMap(t, out["purchase"])
	expectFields(t, "archivada", p, map[string]any{"isArchived": true, "archivedReason": "Liquidada", "status": "En archivo"})
	for _, l := range purchaseList(t, p["inventory"]) {
		if l["isActive"] != false {
			t.Fatalf("los lotes de una compra archivada no están activos: %v", l)
		}
	}
	if a := purchaseMap(t, out["affected"]); len(purchaseList(t, a["baleInventory"])) != 2 || purchaseList(t, a["purchases"])[0]["isArchived"] != true {
		t.Fatalf("affected inesperado: %v", a)
	}
	archivedAt := p["archivedAt"]

	t.Run("archivar dos veces no cambia nada", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPut, path, tok, "", `{"archived":true,"reason":"Otro motivo"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		p := purchaseMap(t, out["purchase"])
		if p["archivedAt"] != archivedAt || p["archivedReason"] != "Liquidada" {
			t.Fatalf("no debía cambiar la fecha ni el motivo: %v", p)
		}
		if n := purchaseHistory(t, id, "archived"); n != 1 {
			t.Fatalf("historial de archivo: %d", n)
		}
	})

	t.Run("repetición con la misma clave", func(t *testing.T) {
		rec, _ := doWrite(t, http.MethodPut, path, tok, purchaseKey(201), `{"archived":true,"reason":" Liquidada "}`)
		if rec.Code != http.StatusOK || rec.Header().Get("Idempotency-Replayed") != "true" {
			t.Fatalf("esperaba la respuesta repetida: %d", rec.Code)
		}
	})

	t.Run("reactivar", func(t *testing.T) {
		for range 2 {
			rec, out := doWrite(t, http.MethodPut, path, tok, "", `{"archived":false}`)
			if rec.Code != http.StatusOK {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
			expectFields(t, "reactivada", purchaseMap(t, out["purchase"]), map[string]any{"isArchived": false, "archivedAt": nil, "archivedReason": "", "status": "En venta"})
		}
		if n := purchaseHistory(t, id, "reactivated"); n != 1 {
			t.Fatalf("historial de reactivación: %d", n)
		}
	})

	t.Run("errores", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPut, path, tok, "", `{}`)
		purchaseExpectError(t, rec, out, 422, "invalid_archive_state", "archived")
		rec, out = doWrite(t, http.MethodPut, path, tok, "", `{"archived":true,"reason":"`+strings.Repeat("r", 501)+`"}`)
		purchaseExpectError(t, rec, out, 422, "invalid_archive_state", "reason")
		otherID, _ := purchaseFixture(t, purchaseOther, 202, "2026-05-01")
		rec, out = doWrite(t, http.MethodPut, "/v1/purchases/"+otherID+"/archive", tok, "", `{"archived":true}`)
		purchaseExpectError(t, rec, out, 404, "purchase_not_found", "")
		if got := getOK(t, purchaseOther, "/v1/purchases/"+otherID); got["isArchived"] != false {
			t.Fatal("la compra de B no debía archivarse")
		}
	})
}

func TestCreateDamagedProduct(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseOwner, nil)
	id, lines := purchaseFixture(t, purchaseOwner, 300, "2026-04-01")
	body := func(inventory string, quantity int, reason string) string {
		return fmt.Sprintf(`{"baleInventoryId":%q,"quantity":%d,"reason":%q}`, inventory, quantity, reason)
	}

	t.Run("registra el daño y devuelve lo afectado", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPost, "/v1/damaged-products", tok, purchaseKey(301), body(lines["Pantalones"], 2, " Rotos "))
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		expectFields(t, "daño", purchaseMap(t, out["damagedProduct"]), map[string]any{
			"quantity": 2.0, "reason": "Rotos", "category": "Pantalones", "isArchived": false,
		})
		a := purchaseMap(t, out["affected"])
		inv := purchaseList(t, a["baleInventory"])
		if len(inv) != 2 {
			t.Fatalf("van todos los lotes de la compra: %v", inv)
		}
		expectFields(t, "pantalones", purchaseLineByCategory(t, inv, "Pantalones"), map[string]any{"damagedPieces": 3.0, "availablePieces": 7.0})
		// 1075.50 / 12 vendibles.
		expectFields(t, "compra", purchaseList(t, a["purchases"])[0], map[string]any{"id": id, "damagedPieces": 3.0, "estimatedUnitCost": "89.63"})
		if cats := purchaseList(t, a["categories"]); len(cats) != 1 || cats[0]["name"] != "Pantalones" {
			t.Fatalf("solo la categoría del lote: %v", cats)
		}
		if len(purchaseList(t, a["customers"])) != 0 {
			t.Fatal("customers va vacío")
		}

		again, replay := doWrite(t, http.MethodPost, "/v1/damaged-products", tok, purchaseKey(301), body(lines["Pantalones"], 2, " Rotos "))
		if again.Header().Get("Idempotency-Replayed") != "true" || !reflect.DeepEqual(out, replay) {
			t.Fatal("esperaba la respuesta repetida")
		}
		if n := purchaseCount(t, `select count(*) from public.damaged_products where bale_inventory_id = $1`, lines["Pantalones"]); n != 2 {
			t.Fatalf("hay %d daños; debía haber 2 (inicial y este)", n)
		}
	})

	t.Run("inventario insuficiente", func(t *testing.T) {
		key := purchaseKey(302)
		rec, out := doWrite(t, http.MethodPost, "/v1/damaged-products", tok, key, body(lines["Pantalones"], 1000, "Rotos"))
		purchaseExpectError(t, rec, out, 409, "insufficient_stock", "")
		if d := purchaseMap(t, purchaseMap(t, out["error"])["details"]); d["available"] != 7.0 {
			t.Fatalf("details: %v", d)
		}
		if purchaseKeyStored(t, purchaseOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
	})

	t.Run("validaciones", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPost, "/v1/damaged-products", tok, purchaseKey(303), body(lines["Pantalones"], 1, "   "))
		purchaseExpectError(t, rec, out, 422, "invalid_damage", "reason")
		rec, out = doWrite(t, http.MethodPost, "/v1/damaged-products", tok, purchaseKey(303), body(lines["Pantalones"], 0, "Rotos"))
		purchaseExpectError(t, rec, out, 422, "invalid_quantity", "quantity")
		rec, out = doWrite(t, http.MethodPost, "/v1/damaged-products", tok, purchaseKey(303), body("x", 1, "Rotos"))
		purchaseExpectError(t, rec, out, 422, "inventory_not_found", "baleInventoryId")
	})

	t.Run("lote de otro negocio", func(t *testing.T) {
		_, otherLines := purchaseFixture(t, purchaseOther, 304, "2026-04-01")
		rec, out := doWrite(t, http.MethodPost, "/v1/damaged-products", tok, purchaseKey(305), body(otherLines["Pantalones"], 1, "Rotos"))
		purchaseExpectError(t, rec, out, 422, "inventory_not_found", "")
		if n := purchaseCount(t, `select count(*) from public.damaged_products where bale_inventory_id = $1`, otherLines["Pantalones"]); n != 1 {
			t.Fatal("no debía registrar el daño en B")
		}
	})

	t.Run("compra archivada", func(t *testing.T) {
		doWrite(t, http.MethodPut, "/v1/purchases/"+id+"/archive", tok, "", `{"archived":true}`)
		rec, out := doWrite(t, http.MethodPost, "/v1/damaged-products", tok, purchaseKey(306), body(lines["Blusas"], 1, "Rotos"))
		purchaseExpectError(t, rec, out, 409, "purchase_archived", "")
	})
}

// Todas las escrituras de este grupo exigen una cuenta activa.
func TestPurchaseExpenseCashWritesRequireActiveAccount(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseSuspended, nil)
	for _, tc := range []struct{ method, path, body string }{
		{http.MethodPost, "/v1/purchases", purchaseCreateBody},
		{http.MethodPut, "/v1/purchases/" + purchaseMissing, `{}`},
		{http.MethodPut, "/v1/purchases/" + purchaseMissing + "/archive", `{"archived":true}`},
		{http.MethodPost, "/v1/damaged-products", `{}`},
		{http.MethodPost, "/v1/expenses", `{}`},
		{http.MethodPut, "/v1/expenses/" + purchaseMissing, `{}`},
		{http.MethodPost, "/v1/monthly-expenses", `{}`},
		{http.MethodPut, "/v1/monthly-expenses/" + purchaseMissing, `{}`},
		{http.MethodPost, "/v1/cash-reconciliations", `{}`},
	} {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			rec, out := doWrite(t, tc.method, tc.path, tok, purchaseKey(900), tc.body)
			purchaseExpectError(t, rec, out, 403, "account_inactive", "")
		})
	}
}
