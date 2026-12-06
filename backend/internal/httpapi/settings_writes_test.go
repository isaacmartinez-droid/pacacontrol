package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
)

const (
	settingsOwner     = "0c0f0c0f-0000-4000-8000-000000000001"
	settingsOther     = "0c0f0c0f-0000-4000-8000-000000000002"
	settingsSuspended = "0c0f0c0f-0000-4000-8000-000000000003"
)

var (
	settingsSeedOnce sync.Once
	// Categorías con inventario de settingsOwner, creadas por una compra.
	settingsShirts, settingsDresses string
)

// settingsNewUser crea una cuenta nueva como lo haría Supabase Auth; su perfil
// de negocio queda pendiente de configurar.
func settingsNewUser(t *testing.T, id string, active bool) {
	t.Helper()
	ctx := context.Background()
	if _, err := database.Pool.Exec(ctx, `insert into auth.users (id) values ($1)`, id); err != nil {
		t.Fatal(err)
	}
	if active {
		if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id = $1`, id); err != nil {
			t.Fatal(err)
		}
	}
}

func settingsSeed(t *testing.T) {
	t.Helper()
	settingsSeedOnce.Do(func() {
		settingsNewUser(t, settingsOwner, true)
		settingsNewUser(t, settingsOther, true)
		settingsNewUser(t, settingsSuspended, false)
		ctx := context.Background()
		err := database.AsUser(ctx, settingsOwner, db.ReadWrite, func(tx pgx.Tx) error {
			var bale string
			if err := tx.QueryRow(ctx, `select id::text from public.create_bale_with_expense_details(
				'2026-09-01'::date, 500::numeric, 0::numeric, 0::numeric, $1::jsonb, '[]'::jsonb)`,
				`[{"name":"Camisas","quantity":10,"damagedPieces":0,"priceLevel":"economic"},
				  {"name":"Vestidos","quantity":5,"damagedPieces":0,"priceLevel":"economic"}]`).Scan(&bale); err != nil {
				return err
			}
			if err := tx.QueryRow(ctx, `select id::text from public.categories where name = 'Camisas'`).Scan(&settingsShirts); err != nil {
				return err
			}
			return tx.QueryRow(ctx, `select id::text from public.categories where name = 'Vestidos'`).Scan(&settingsDresses)
		})
		if err != nil {
			t.Fatal(err)
		}
	})
}

func settingsKeyStored(t *testing.T, owner, key string) bool {
	t.Helper()
	var n int
	if err := database.Pool.QueryRow(context.Background(),
		`select count(*) from public.api_idempotency_keys where owner_id = $1 and key = $2`, owner, key).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n > 0
}

func settingsField(body map[string]any) any {
	if e, ok := body["error"].(map[string]any); ok {
		return e["field"]
	}
	return nil
}

// settingsRules son reglas válidas con decimales que float64 no representa
// exactamente.
func settingsRules() map[string]any {
	return map[string]any{
		"economicFactor": json.Number("1.05"), "standardFactor": json.Number("1.3"),
		"premiumFactor": json.Number("1.6"), "specialFactor": json.Number("2.25"),
		"roundingStep": json.Number("10"), "minimumPrice": json.Number("12.5"),
		"maximumPrice": json.Number("900"), "estimatedDamagePercent": json.Number("7.5"),
		"liquidationDiscountPercent": json.Number("25"), "wholesaleDiscountPercent": json.Number("10"),
		"wholesaleMinQuantity": json.Number("12"),
	}
}

func settingsPayload(mutate func(map[string]any)) string {
	body := map[string]any{
		"dashboardKpis":             []string{"collected", "receivables", "damagedPieces"},
		"dashboardPeriod":           "week",
		"defaultPaymentMethod":      "transfer",
		"defaultPaymentStatus":      "pending",
		"defaultTargetProfitAmount": "1500.5",
		"defaultDeliveryCost":       "80",
		"defaultDeliveryCharge":     "100.25",
		"warnBelowRecommended":      false,
		"defaultPricingRules":       settingsRules(),
		"pricingRuleTemplates": []any{
			map[string]any{"id": "rule-a", "name": "  Liquidación  ", "rules": settingsRules()},
		},
	}
	if mutate != nil {
		mutate(body)
	}
	raw, err := json.Marshal(body)
	if err != nil {
		panic(err)
	}
	return string(raw)
}

// settingsJSONNumbers lee un objeto jsonb conservando el texto de cada número.
func settingsJSONNumbers(t *testing.T, raw []byte) map[string]string {
	t.Helper()
	var m map[string]json.Number
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	if err := dec.Decode(&m); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for k, v := range m {
		out[k] = v.String()
	}
	return out
}

var settingsExpectedRules = map[string]string{
	"economicFactor": "1.05", "standardFactor": "1.3", "premiumFactor": "1.6", "specialFactor": "2.25",
	"roundingStep": "10", "minimumPrice": "12.5", "maximumPrice": "900", "estimatedDamagePercent": "7.5",
	"liquidationDiscountPercent": "25", "wholesaleDiscountPercent": "10", "wholesaleMinQuantity": "12",
}

func TestSettingsReplace(t *testing.T) {
	settingsSeed(t)
	tok := token(t, settingsOwner, nil)
	ctx := context.Background()

	t.Run("guarda los valores exactos y no toca default_target_margin", func(t *testing.T) {
		if _, err := database.Pool.Exec(ctx, `update public.business_settings set default_target_margin = 33 where owner_id = $1`, settingsOwner); err != nil {
			t.Fatal(err)
		}
		rec, body := doWrite(t, http.MethodPut, "/v1/settings", tok, "", settingsPayload(nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		st := body["settings"].(map[string]any)
		if st["dashboardPeriod"] != "week" || st["defaultPaymentMethod"] != "transfer" || st["defaultPaymentStatus"] != "pending" ||
			st["defaultTargetProfitAmount"] != "1500.50" || st["defaultDeliveryCost"] != "80.00" ||
			st["defaultDeliveryCharge"] != "100.25" || st["warnBelowRecommended"] != false {
			t.Fatalf("preferencias inesperadas: %v", st)
		}
		if kpis, _ := json.Marshal(st["dashboardKpis"]); string(kpis) != `["collected","receivables","damagedPieces"]` {
			t.Fatalf("indicadores inesperados: %s", kpis)
		}
		if body["businessProfile"] == nil {
			t.Fatal("falta el perfil del negocio")
		}

		var (
			kpis                                 []string
			period, target, cost, charge, margin string
			warn                                 bool
			rules, templates                     []byte
		)
		if err := database.Pool.QueryRow(ctx, `select dashboard_kpis, dashboard_period, default_target_profit_amount::text,
			default_delivery_cost::text, default_delivery_charge::text, default_target_margin::text, warn_below_recommended,
			default_pricing_rules::text, pricing_rule_templates::text
			from public.business_settings where owner_id = $1`, settingsOwner).Scan(
			&kpis, &period, &target, &cost, &charge, &margin, &warn, &rules, &templates); err != nil {
			t.Fatal(err)
		}
		if strings.Join(kpis, ",") != "collected,receivables,damagedPieces" || period != "week" ||
			target != "1500.50" || cost != "80.00" || charge != "100.25" || warn {
			t.Fatalf("fila inesperada: %v %s %s %s %s %v", kpis, period, target, cost, charge, warn)
		}
		if margin != "33.00" {
			t.Fatalf("default_target_margin cambió a %s", margin)
		}
		got := settingsJSONNumbers(t, rules)
		for k, v := range settingsExpectedRules {
			if got[k] != v {
				t.Errorf("default_pricing_rules.%s = %q; esperaba %q", k, got[k], v)
			}
		}
		if len(got) != len(settingsExpectedRules) {
			t.Errorf("claves de más en las reglas: %v", got)
		}
		var tpl []struct {
			ID    string          `json:"id"`
			Name  string          `json:"name"`
			Rules json.RawMessage `json:"rules"`
		}
		if err := json.Unmarshal(templates, &tpl); err != nil {
			t.Fatal(err)
		}
		if len(tpl) != 1 || tpl[0].ID != "rule-a" || tpl[0].Name != "Liquidación" ||
			settingsJSONNumbers(t, tpl[0].Rules)["economicFactor"] != "1.05" {
			t.Fatalf("plantillas inesperadas: %s", templates)
		}
	})

	t.Run("reintento con la misma clave repite la respuesta", func(t *testing.T) {
		key := "0c0f0c0f-aaaa-4000-8000-000000000001"
		payload := settingsPayload(func(b map[string]any) { b["dashboardPeriod"] = "today" })
		first, b1 := doWrite(t, http.MethodPut, "/v1/settings", tok, key, payload)
		second, b2 := doWrite(t, http.MethodPut, "/v1/settings", tok, key, payload)
		if first.Code != http.StatusOK || second.Code != http.StatusOK || second.Header().Get("Idempotency-Replayed") != "true" {
			t.Fatalf("status %d y %d, repetida %q", first.Code, second.Code, second.Header().Get("Idempotency-Replayed"))
		}
		j1, _ := json.Marshal(b1)
		j2, _ := json.Marshal(b2)
		if string(j1) != string(j2) {
			t.Fatalf("respuestas distintas:\n%s\n%s", j1, j2)
		}
		rec, body := doWrite(t, http.MethodPut, "/v1/settings", tok, key, settingsPayload(nil))
		if rec.Code != http.StatusConflict || errCode(body) != "idempotency_key_reused" {
			t.Fatalf("esperaba 409 idempotency_key_reused, obtuve %d %v", rec.Code, body)
		}
	})

	t.Run("reglas inválidas se rechazan sin guardar la clave", func(t *testing.T) {
		key := "0c0f0c0f-aaaa-4000-8000-000000000002"
		payload := settingsPayload(func(b map[string]any) {
			b["dashboardPeriod"] = "month"
			b["defaultPricingRules"].(map[string]any)["standardFactor"] = json.Number("1")
		})
		rec, body := doWrite(t, http.MethodPut, "/v1/settings", tok, key, payload)
		if rec.Code != http.StatusUnprocessableEntity || errCode(body) != "invalid_pricing_rules" ||
			settingsField(body) != "defaultPricingRules.standardFactor" {
			t.Fatalf("esperaba 422 invalid_pricing_rules, obtuve %d %v", rec.Code, body)
		}
		if settingsKeyStored(t, settingsOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
		var period string
		if err := database.Pool.QueryRow(ctx, `select dashboard_period from public.business_settings where owner_id = $1`, settingsOwner).Scan(&period); err != nil {
			t.Fatal(err)
		}
		if period != "today" {
			t.Fatalf("el rechazo cambió las preferencias: %s", period)
		}
	})

	for name, tc := range map[string]struct {
		mutate func(map[string]any)
		status int
		code   string
		field  string
	}{
		"cinco indicadores": {func(b map[string]any) {
			b["dashboardKpis"] = []string{"netResult", "collected", "receivables", "baleInvestment", "inventoryValue"}
		}, 422, "invalid_settings", "dashboardKpis"},
		"indicador repetido":    {func(b map[string]any) { b["dashboardKpis"] = []string{"collected", "collected"} }, 422, "invalid_settings", "dashboardKpis[1]"},
		"indicador desconocido": {func(b map[string]any) { b["dashboardKpis"] = []string{"otro"} }, 422, "invalid_settings", "dashboardKpis[0]"},
		"período inválido":      {func(b map[string]any) { b["dashboardPeriod"] = "year" }, 422, "invalid_settings", "dashboardPeriod"},
		"método inválido":       {func(b map[string]any) { b["defaultPaymentMethod"] = "cheque" }, 422, "invalid_settings", "defaultPaymentMethod"},
		"sin aviso":             {func(b map[string]any) { delete(b, "warnBelowRecommended") }, 422, "invalid_settings", "warnBelowRecommended"},
		"tres decimales":        {func(b map[string]any) { b["defaultDeliveryCost"] = "10.555" }, 422, "invalid_amount", "defaultDeliveryCost"},
		"monto negativo":        {func(b map[string]any) { b["defaultDeliveryCharge"] = "-1" }, 422, "invalid_amount", "defaultDeliveryCharge"},
		"monto como número":     {func(b map[string]any) { b["defaultDeliveryCost"] = 10 }, 400, "invalid_body", ""},
		"factor como texto": {func(b map[string]any) {
			b["defaultPricingRules"].(map[string]any)["economicFactor"] = "1"
		}, 400, "invalid_body", ""},
		"regla desconocida": {func(b map[string]any) {
			b["defaultPricingRules"].(map[string]any)["otra"] = json.Number("1")
		}, 400, "invalid_body", ""},
		"regla ausente": {func(b map[string]any) {
			delete(b["defaultPricingRules"].(map[string]any), "minimumPrice")
		}, 422, "invalid_pricing_rules", "defaultPricingRules.minimumPrice"},
		"máximo menor que mínimo": {func(b map[string]any) {
			b["defaultPricingRules"].(map[string]any)["maximumPrice"] = json.Number("10")
		}, 422, "invalid_pricing_rules", "defaultPricingRules.maximumPrice"},
		"mayoreo con decimales": {func(b map[string]any) {
			b["defaultPricingRules"].(map[string]any)["wholesaleMinQuantity"] = json.Number("6.5")
		}, 422, "invalid_pricing_rules", "defaultPricingRules.wholesaleMinQuantity"},
		"redondeo de plantilla": {func(b map[string]any) {
			b["pricingRuleTemplates"].([]any)[0].(map[string]any)["rules"].(map[string]any)["roundingStep"] = json.Number("3")
		}, 422, "invalid_pricing_rules", "pricingRuleTemplates[0].rules.roundingStep"},
		"plantillas repetidas": {func(b map[string]any) {
			b["pricingRuleTemplates"] = []any{
				map[string]any{"id": "x", "name": "Uno", "rules": settingsRules()},
				map[string]any{"id": "x", "name": "Dos", "rules": settingsRules()},
			}
		}, 422, "invalid_settings", "pricingRuleTemplates[1].id"},
		"campo desconocido": {func(b map[string]any) { b["defaultTargetMargin"] = 40 }, 400, "invalid_body", ""},
	} {
		t.Run(name, func(t *testing.T) {
			rec, body := doWrite(t, http.MethodPut, "/v1/settings", tok, "", settingsPayload(tc.mutate))
			if rec.Code != tc.status || errCode(body) != tc.code {
				t.Fatalf("esperaba %d %s, obtuve %d %v", tc.status, tc.code, rec.Code, body)
			}
			if tc.field != "" && settingsField(body) != tc.field {
				t.Fatalf("esperaba field %q, obtuve %v", tc.field, body)
			}
		})
	}

	t.Run("no cambia las preferencias de otra cuenta", func(t *testing.T) {
		var period, method string
		if err := database.Pool.QueryRow(ctx, `select dashboard_period, default_payment_method from public.business_settings where owner_id = $1`, settingsOther).Scan(&period, &method); err != nil {
			t.Fatal(err)
		}
		if period != "month" || method != "cash" {
			t.Fatalf("la otra cuenta cambió: %s %s", period, method)
		}
		_, other := doWrite(t, http.MethodGet, "/v1/settings", token(t, settingsOther, nil), "", "")
		if other["settings"].(map[string]any)["dashboardPeriod"] != "month" {
			t.Fatalf("la otra cuenta ve preferencias ajenas: %v", other)
		}
	})

	t.Run("cuenta suspendida", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPut, "/v1/settings", token(t, settingsSuspended, nil), "", settingsPayload(nil))
		if rec.Code != http.StatusForbidden || errCode(body) != "account_inactive" {
			t.Fatalf("esperaba 403 account_inactive, obtuve %d %v", rec.Code, body)
		}
	})
}

func categoryCount(t *testing.T, owner, name string) int {
	t.Helper()
	var n int
	if err := database.Pool.QueryRow(context.Background(),
		`select count(*) from public.categories where owner_id = $1 and lower(name) = lower($2)`, owner, name).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestCategoryCreate(t *testing.T) {
	settingsSeed(t)
	tok := token(t, settingsOwner, nil)
	ctx := context.Background()

	t.Run("crea la categoría elegida", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/categories", tok, "0c0f0c0f-bbbb-4000-8000-000000000001", `{"name":"  Ropa   de niño "}`)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		prices := body["prices"].(map[string]any)
		if body["name"] != "Ropa de niño" || body["isUserCreated"] != true || body["receivedPieces"] != float64(0) ||
			body["availablePieces"] != float64(0) || prices["economic"] != "0.00" || prices["premium"] != "0.00" {
			t.Fatalf("categoría inesperada: %v", body)
		}
		var slug, owner string
		var chosen bool
		if err := database.Pool.QueryRow(ctx, `select slug, owner_id::text, is_user_created from public.categories where id = $1`, body["id"]).Scan(&slug, &owner, &chosen); err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(slug, "category-") || owner != settingsOwner || !chosen {
			t.Fatalf("fila inesperada: %s %s %v", slug, owner, chosen)
		}
	})

	t.Run("una existente con otras mayúsculas se marca como elegida", func(t *testing.T) {
		var id string
		if err := database.Pool.QueryRow(ctx, `insert into public.categories (owner_id, slug, name) values ($1, 'calzado-previo', 'Calzado') returning id::text`, settingsOwner).Scan(&id); err != nil {
			t.Fatal(err)
		}
		rec, body := doWrite(t, http.MethodPost, "/v1/categories", tok, "0c0f0c0f-bbbb-4000-8000-000000000002", `{"name":"calzado"}`)
		if rec.Code != http.StatusCreated || body["id"] != id || body["name"] != "Calzado" || body["isUserCreated"] != true {
			t.Fatalf("esperaba la existente %s marcada, obtuve %d %v", id, rec.Code, body)
		}
		if n := categoryCount(t, settingsOwner, "calzado"); n != 1 {
			t.Fatalf("hay %d categorías; debía haber 1", n)
		}
	})

	t.Run("reintento con la misma clave", func(t *testing.T) {
		key := "0c0f0c0f-bbbb-4000-8000-000000000003"
		first, b1 := doWrite(t, http.MethodPost, "/v1/categories", tok, key, `{"name":"Bolsos"}`)
		second, b2 := doWrite(t, http.MethodPost, "/v1/categories", tok, key, `{"name":"Bolsos"}`)
		if first.Code != http.StatusCreated || second.Code != http.StatusCreated ||
			second.Header().Get("Idempotency-Replayed") != "true" || b1["id"] != b2["id"] {
			t.Fatalf("no repitió la respuesta: %d %d %v %v", first.Code, second.Code, b1, b2)
		}
	})

	t.Run("un rechazo no guarda la clave", func(t *testing.T) {
		key := "0c0f0c0f-bbbb-4000-8000-000000000004"
		rec, body := doWrite(t, http.MethodPost, "/v1/categories", tok, key, `{"name":"   "}`)
		if rec.Code != http.StatusUnprocessableEntity || errCode(body) != "invalid_categories" || settingsField(body) != "name" {
			t.Fatalf("esperaba 422 invalid_categories en name, obtuve %d %v", rec.Code, body)
		}
		if settingsKeyStored(t, settingsOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
		rec, body = doWrite(t, http.MethodPost, "/v1/categories", tok, "0c0f0c0f-bbbb-4000-8000-000000000005", `{"name":"`+strings.Repeat("a", 81)+`"}`)
		if rec.Code != http.StatusUnprocessableEntity || errCode(body) != "invalid_categories" {
			t.Fatalf("esperaba 422 por nombre largo, obtuve %d %v", rec.Code, body)
		}
	})

	t.Run("creaciones simultáneas devuelven la misma categoría", func(t *testing.T) {
		ids := make([]any, 8)
		codes := make([]int, 8)
		var wg sync.WaitGroup
		for i := range ids {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				key := "0c0f0c0f-bbbb-4000-8000-00000000010" + string(rune('0'+i))
				rec, body := doWrite(t, http.MethodPost, "/v1/categories", tok, key, `{"name":"Simultánea"}`)
				codes[i], ids[i] = rec.Code, body["id"]
			}(i)
		}
		wg.Wait()
		for i := range ids {
			if codes[i] != http.StatusCreated || ids[i] == nil || ids[i] != ids[0] {
				t.Fatalf("todas debían devolver la misma categoría con 201: %v %v", codes, ids)
			}
		}
		if n := categoryCount(t, settingsOwner, "Simultánea"); n != 1 {
			t.Fatalf("hay %d categorías; debía haber 1", n)
		}
	})

	t.Run("cada cuenta tiene sus categorías", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/categories", token(t, settingsOther, nil), "0c0f0c0f-bbbb-4000-8000-000000000006", `{"name":"Bolsos"}`)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		if categoryCount(t, settingsOther, "Bolsos") != 1 || categoryCount(t, settingsOwner, "Bolsos") != 1 {
			t.Fatal("cada cuenta debía tener su propia categoría")
		}
		var owner string
		if err := database.Pool.QueryRow(ctx, `select owner_id::text from public.categories where id = $1`, body["id"]).Scan(&owner); err != nil {
			t.Fatal(err)
		}
		if owner != settingsOther {
			t.Fatalf("la categoría quedó en otra cuenta: %s", owner)
		}
	})

	for name, tc := range map[string]struct {
		key, body string
		status    int
		code      string
	}{
		"sin clave":         {"", `{"name":"X"}`, 400, "idempotency_key_required"},
		"campo desconocido": {"0c0f0c0f-bbbb-4000-8000-000000000007", `{"name":"X","slug":"x"}`, 400, "invalid_body"},
	} {
		t.Run(name, func(t *testing.T) {
			rec, body := doWrite(t, http.MethodPost, "/v1/categories", tok, tc.key, tc.body)
			if rec.Code != tc.status || errCode(body) != tc.code {
				t.Fatalf("esperaba %d %s, obtuve %d %v", tc.status, tc.code, rec.Code, body)
			}
		})
	}

	t.Run("cuenta suspendida", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/categories", token(t, settingsSuspended, nil), "0c0f0c0f-bbbb-4000-8000-000000000008", `{"name":"X"}`)
		if rec.Code != http.StatusForbidden || errCode(body) != "account_inactive" {
			t.Fatalf("esperaba 403 account_inactive, obtuve %d %v", rec.Code, body)
		}
	})
}

func categoryStoredPrices(t *testing.T, id string) string {
	t.Helper()
	var economic, standard, premium *string
	if err := database.Pool.QueryRow(context.Background(), `select economic_price::text, standard_price::text, premium_price::text
		from public.categories where id = $1`, id).Scan(&economic, &standard, &premium); err != nil {
		t.Fatal(err)
	}
	show := func(v *string) string {
		if v == nil {
			return "null"
		}
		return *v
	}
	return show(economic) + "/" + show(standard) + "/" + show(premium)
}

func TestCategoryPrices(t *testing.T) {
	settingsSeed(t)
	tok := token(t, settingsOwner, nil)

	t.Run("guarda los precios y devuelve lo afectado", func(t *testing.T) {
		payload := `{"rules":[{"categoryId":"` + settingsShirts + `","economicPrice":"100.1","standardPrice":"150","premiumPrice":"0"}]}`
		rec, body := doWrite(t, http.MethodPut, "/v1/categories/prices", tok, "", payload)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		if got := categoryStoredPrices(t, settingsShirts); got != "100.10/150.00/null" {
			t.Fatalf("precios guardados: %s", got)
		}
		if got := categoryStoredPrices(t, settingsDresses); got != "null/null/null" {
			t.Fatalf("cambió una categoría no enviada: %s", got)
		}
		affected := body["affected"].(map[string]any)
		cats := affected["categories"].([]any)
		if len(cats) != 1 {
			t.Fatalf("categorías afectadas: %v", cats)
		}
		cat := cats[0].(map[string]any)
		prices := cat["prices"].(map[string]any)
		if cat["id"] != settingsShirts || prices["economic"] != "100.10" || prices["standard"] != "150.00" || prices["premium"] != "0.00" {
			t.Fatalf("categoría afectada inesperada: %v", cat)
		}
		lots := affected["baleInventory"].([]any)
		if len(lots) != 1 || lots[0].(map[string]any)["categoryId"] != settingsShirts {
			t.Fatalf("lotes afectados: %v", lots)
		}
		if len(affected["purchases"].([]any)) != 0 || len(affected["customers"].([]any)) != 0 {
			t.Fatalf("compras y clientes deben ir vacíos: %v", affected)
		}
	})

	t.Run("reintento con la misma clave", func(t *testing.T) {
		key := "0c0f0c0f-cccc-4000-8000-000000000001"
		payload := `{"rules":[{"categoryId":"` + settingsDresses + `","economicPrice":"50","standardPrice":"60","premiumPrice":"70"}]}`
		first, _ := doWrite(t, http.MethodPut, "/v1/categories/prices", tok, key, payload)
		second, _ := doWrite(t, http.MethodPut, "/v1/categories/prices", tok, key, payload)
		if first.Code != http.StatusOK || second.Code != http.StatusOK || second.Header().Get("Idempotency-Replayed") != "true" {
			t.Fatalf("status %d y %d, repetida %q", first.Code, second.Code, second.Header().Get("Idempotency-Replayed"))
		}
		if got := categoryStoredPrices(t, settingsDresses); got != "50.00/60.00/70.00" {
			t.Fatalf("precios guardados: %s", got)
		}
	})

	t.Run("precios desordenados no se guardan ni guardan la clave", func(t *testing.T) {
		key := "0c0f0c0f-cccc-4000-8000-000000000002"
		payload := `{"rules":[{"categoryId":"` + settingsDresses + `","economicPrice":"80","standardPrice":"60","premiumPrice":"90"}]}`
		rec, body := doWrite(t, http.MethodPut, "/v1/categories/prices", tok, key, payload)
		if rec.Code != http.StatusUnprocessableEntity || errCode(body) != "price_order_invalid" || settingsField(body) != "rules[0].economicPrice" {
			t.Fatalf("esperaba 422 price_order_invalid, obtuve %d %v", rec.Code, body)
		}
		if settingsKeyStored(t, settingsOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
		if got := categoryStoredPrices(t, settingsDresses); got != "50.00/60.00/70.00" {
			t.Fatalf("el rechazo cambió precios: %s", got)
		}
	})

	var otherCategory string
	if err := database.Pool.QueryRow(context.Background(), `insert into public.categories (owner_id, slug, name) values ($1, 'ajena', 'Ajena') returning id::text`, settingsOther).Scan(&otherCategory); err != nil {
		t.Fatal(err)
	}
	rule := func(id, e, s, p string) string {
		return `{"rules":[{"categoryId":"` + id + `","economicPrice":"` + e + `","standardPrice":"` + s + `","premiumPrice":"` + p + `"}]}`
	}
	for name, tc := range map[string]struct {
		body   string
		status int
		code   string
		field  string
	}{
		"normal sobre premium":    {rule(settingsDresses, "0", "90", "80"), 422, "price_order_invalid", "rules[0].standardPrice"},
		"económico sobre premium": {rule(settingsDresses, "95", "0", "80"), 422, "price_order_invalid", "rules[0].economicPrice"},
		"tres decimales":          {rule(settingsDresses, "1.005", "2", "3"), 422, "invalid_amount", "rules[0].economicPrice"},
		"monto vacío":             {rule(settingsDresses, "", "2", "3"), 422, "invalid_amount", "rules[0].economicPrice"},
		"lista vacía":             {`{"rules":[]}`, 422, "invalid_category_prices", "rules"},
		"categoría repetida": {`{"rules":[{"categoryId":"` + settingsDresses + `","economicPrice":"1","standardPrice":"2","premiumPrice":"3"},` +
			`{"categoryId":"` + strings.ToUpper(settingsDresses) + `","economicPrice":"1","standardPrice":"2","premiumPrice":"3"}]}`, 422, "invalid_category_prices", "rules[1].categoryId"},
		"id inválido":        {rule("no-es-uuid", "1", "2", "3"), 422, "category_not_found", "rules[0].categoryId"},
		"categoría ajena":    {rule(otherCategory, "1", "2", "3"), 422, "category_not_found", ""},
		"precio como número": {`{"rules":[{"categoryId":"` + settingsDresses + `","economicPrice":1,"standardPrice":"2","premiumPrice":"3"}]}`, 400, "invalid_body", ""},
	} {
		t.Run(name, func(t *testing.T) {
			rec, body := doWrite(t, http.MethodPut, "/v1/categories/prices", tok, "", tc.body)
			if rec.Code != tc.status || errCode(body) != tc.code {
				t.Fatalf("esperaba %d %s, obtuve %d %v", tc.status, tc.code, rec.Code, body)
			}
			if tc.field != "" && settingsField(body) != tc.field {
				t.Fatalf("esperaba field %q, obtuve %v", tc.field, body)
			}
		})
	}
	if got := categoryStoredPrices(t, otherCategory); got != "null/null/null" {
		t.Fatalf("cambió la categoría de otra cuenta: %s", got)
	}

	t.Run("cuenta suspendida", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPut, "/v1/categories/prices", token(t, settingsSuspended, nil), "", rule(settingsDresses, "1", "2", "3"))
		if rec.Code != http.StatusForbidden || errCode(body) != "account_inactive" {
			t.Fatalf("esperaba 403 account_inactive, obtuve %d %v", rec.Code, body)
		}
	})
}
