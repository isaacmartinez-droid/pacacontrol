package httpapi_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// Cuentas nuevas: su perfil de negocio nace pendiente de configurar.
const (
	onboardingDraftUser     = "0c0f0c0f-0000-4000-8000-000000000011"
	onboardingDraftOther    = "0c0f0c0f-0000-4000-8000-000000000012"
	onboardingCompleteUser  = "0c0f0c0f-0000-4000-8000-000000000013"
	onboardingErrorsUser    = "0c0f0c0f-0000-4000-8000-000000000014"
	onboardingPendingUser   = "0c0f0c0f-0000-4000-8000-000000000015"
	onboardingCompletedUser = "0c0f0c0f-0000-4000-8000-000000000016"
)

func onboardingStatus(t *testing.T, owner string) (status string, step int, draft string) {
	t.Helper()
	if err := database.Pool.QueryRow(context.Background(), `select onboarding_status, onboarding_step, onboarding_draft::text
		from public.business_profiles where owner_id = $1`, owner).Scan(&status, &step, &draft); err != nil {
		t.Fatal(err)
	}
	return status, step, draft
}

func onboardingCompletePayload(mutate func(map[string]any)) string {
	body := map[string]any{
		"businessName":        "  Mi Tienda ",
		"activityDescription": " Venta de ropa ",
		"templateKey":         "clothing_footwear",
		"inventoryMode":       "units",
		"tracksVariants":      true,
		"salesMode":           "both",
		"fulfillmentMethods":  []string{"pickup", "delivery"},
		"categories":          []string{"Ropa", " Calzado   nuevo "},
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

func TestOnboardingDraft(t *testing.T) {
	settingsSeed(t)
	settingsNewUser(t, onboardingDraftUser, true)
	settingsNewUser(t, onboardingDraftOther, true)
	tok := token(t, onboardingDraftUser, nil)

	t.Run("guarda el avance", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPut, "/v1/onboarding/draft", tok, "",
			`{"step":2,"draft":{"businessName":"Tienda","categories":["A","B"],"precio":1.10}}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		p := body["businessProfile"].(map[string]any)
		draft, _ := json.Marshal(p["onboardingDraft"])
		if p["onboardingStatus"] != "in_progress" || p["onboardingStep"] != float64(2) ||
			string(draft) != `{"businessName":"Tienda","categories":["A","B"],"precio":1.1}` {
			t.Fatalf("perfil inesperado: %v", p)
		}
		status, step, stored := onboardingStatus(t, onboardingDraftUser)
		if status != "in_progress" || step != 2 || stored != `{"precio": 1.10, "categories": ["A", "B"], "businessName": "Tienda"}` {
			t.Fatalf("fila inesperada: %s %d %s", status, step, stored)
		}
	})

	t.Run("reintento con la misma clave", func(t *testing.T) {
		key, payload := "0c0f0c0f-dddd-4000-8000-000000000001", `{"step":3,"draft":{"businessName":"Tienda 3"}}`
		first, _ := doWrite(t, http.MethodPut, "/v1/onboarding/draft", tok, key, payload)
		second, _ := doWrite(t, http.MethodPut, "/v1/onboarding/draft", tok, key, payload)
		if first.Code != http.StatusOK || second.Code != http.StatusOK || second.Header().Get("Idempotency-Replayed") != "true" {
			t.Fatalf("status %d y %d, repetida %q", first.Code, second.Code, second.Header().Get("Idempotency-Replayed"))
		}
		rec, body := doWrite(t, http.MethodPut, "/v1/onboarding/draft", tok, key, `{"step":4,"draft":{}}`)
		if rec.Code != http.StatusConflict || errCode(body) != "idempotency_key_reused" {
			t.Fatalf("esperaba 409 idempotency_key_reused, obtuve %d %v", rec.Code, body)
		}
	})

	t.Run("un rechazo no guarda la clave ni el avance", func(t *testing.T) {
		key := "0c0f0c0f-dddd-4000-8000-000000000002"
		rec, body := doWrite(t, http.MethodPut, "/v1/onboarding/draft", tok, key, `{"step":8,"draft":{}}`)
		if rec.Code != http.StatusUnprocessableEntity || errCode(body) != "invalid_onboarding_draft" || settingsField(body) != "step" {
			t.Fatalf("esperaba 422 invalid_onboarding_draft en step, obtuve %d %v", rec.Code, body)
		}
		if settingsKeyStored(t, onboardingDraftUser, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
		if _, step, _ := onboardingStatus(t, onboardingDraftUser); step != 3 {
			t.Fatalf("el rechazo cambió el paso: %d", step)
		}
	})

	for name, tc := range map[string]struct {
		body   string
		status int
		code   string
		field  string
	}{
		"paso negativo":     {`{"step":-1,"draft":{}}`, 422, "invalid_onboarding_draft", "step"},
		"sin paso":          {`{"draft":{}}`, 422, "invalid_onboarding_draft", "step"},
		"avance en lista":   {`{"step":1,"draft":[]}`, 422, "invalid_onboarding_draft", "draft"},
		"avance nulo":       {`{"step":1,"draft":null}`, 422, "invalid_onboarding_draft", "draft"},
		"avance enorme":     {`{"step":1,"draft":{"x":"` + strings.Repeat("a", 16001) + `"}}`, 422, "invalid_onboarding_draft", "draft"},
		"paso con decimal":  {`{"step":1.5,"draft":{}}`, 400, "invalid_body", ""},
		"campo desconocido": {`{"step":1,"draft":{},"status":"completed"}`, 400, "invalid_body", ""},
	} {
		t.Run(name, func(t *testing.T) {
			rec, body := doWrite(t, http.MethodPut, "/v1/onboarding/draft", tok, "", tc.body)
			if rec.Code != tc.status || errCode(body) != tc.code {
				t.Fatalf("esperaba %d %s, obtuve %d %v", tc.status, tc.code, rec.Code, body)
			}
			if tc.field != "" && settingsField(body) != tc.field {
				t.Fatalf("esperaba field %q, obtuve %v", tc.field, body)
			}
		})
	}

	t.Run("no cambia el avance de otra cuenta", func(t *testing.T) {
		if status, step, draft := onboardingStatus(t, onboardingDraftOther); status != "pending" || step != 0 || draft != "{}" {
			t.Fatalf("la otra cuenta cambió: %s %d %s", status, step, draft)
		}
	})

	t.Run("después de completar es 409 onboarding_completed", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/onboarding/complete", tok, "0c0f0c0f-dddd-4000-8000-000000000003", onboardingCompletePayload(nil))
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		key := "0c0f0c0f-dddd-4000-8000-000000000004"
		rec, body = doWrite(t, http.MethodPut, "/v1/onboarding/draft", tok, key, `{"step":1,"draft":{}}`)
		if rec.Code != http.StatusConflict || errCode(body) != "onboarding_completed" {
			t.Fatalf("esperaba 409 onboarding_completed, obtuve %d %v", rec.Code, body)
		}
		if settingsKeyStored(t, onboardingDraftUser, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
		if status, step, _ := onboardingStatus(t, onboardingDraftUser); status != "completed" || step != 7 {
			t.Fatalf("el borrador cambió un perfil completo: %s %d", status, step)
		}
	})

	t.Run("cuenta suspendida", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPut, "/v1/onboarding/draft", token(t, settingsSuspended, nil), "", `{"step":1,"draft":{}}`)
		if rec.Code != http.StatusForbidden || errCode(body) != "account_inactive" {
			t.Fatalf("esperaba 403 account_inactive, obtuve %d %v", rec.Code, body)
		}
	})
}

func TestOnboardingComplete(t *testing.T) {
	settingsSeed(t)
	settingsNewUser(t, onboardingCompleteUser, true)
	settingsNewUser(t, onboardingErrorsUser, true)
	tok := token(t, onboardingCompleteUser, nil)
	ctx := context.Background()

	// Una categoría previa con otras mayúsculas se reutiliza, no se duplica.
	var previous string
	if err := database.Pool.QueryRow(ctx, `insert into public.categories (owner_id, slug, name) values ($1, 'ropa-previa', 'ropa') returning id::text`, onboardingCompleteUser).Scan(&previous); err != nil {
		t.Fatal(err)
	}

	key := "0c0f0c0f-eeee-4000-8000-000000000001"
	var firstBody []byte
	t.Run("completa la configuración", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/onboarding/complete", tok, key, onboardingCompletePayload(nil))
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		firstBody = rec.Body.Bytes()
		p := body["businessProfile"].(map[string]any)
		vocabulary, _ := json.Marshal(p["vocabulary"])
		fulfillment, _ := json.Marshal(p["fulfillmentMethods"])
		draft, _ := json.Marshal(p["onboardingDraft"])
		if p["businessName"] != "Mi Tienda" || p["activityDescription"] != "Venta de ropa" ||
			p["templateKey"] != "clothing_footwear" || p["templateVersion"] != float64(1) ||
			p["inventoryMode"] != "units" || p["tracksVariants"] != true || p["salesMode"] != "both" ||
			string(fulfillment) != `["pickup","delivery"]` || p["onboardingStatus"] != "completed" ||
			p["onboardingStep"] != float64(7) || string(draft) != `{}` || p["completedAt"] == nil ||
			string(vocabulary) != `{"inventoryUnitPlural":"Piezas","inventoryUnitSingular":"Pieza","purchasePlural":"Compras","purchaseSingular":"Compra"}` {
			t.Fatalf("perfil inesperado: %v", p)
		}
		if body["settings"].(map[string]any)["dashboardPeriod"] != "month" {
			t.Fatalf("faltan las preferencias: %v", body["settings"])
		}
		cats := body["categories"].([]any)
		if len(cats) != 2 {
			t.Fatalf("categorías inesperadas: %v", cats)
		}
		byName := map[string]map[string]any{}
		for _, c := range cats {
			m := c.(map[string]any)
			byName[m["name"].(string)] = m
		}
		if byName["ropa"]["id"] != previous || byName["ropa"]["isUserCreated"] != true || byName["Calzado nuevo"]["isUserCreated"] != true {
			t.Fatalf("categorías inesperadas: %v", cats)
		}
		var n int
		if err := database.Pool.QueryRow(ctx, `select count(*) from public.categories where owner_id = $1`, onboardingCompleteUser).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 2 {
			t.Fatalf("hay %d categorías; debía haber 2", n)
		}
		var activity string
		if err := database.Pool.QueryRow(ctx, `select activity_description from public.business_profiles where owner_id = $1`, onboardingCompleteUser).Scan(&activity); err != nil {
			t.Fatal(err)
		}
		if activity != "Venta de ropa" {
			t.Fatalf("descripción guardada: %q", activity)
		}
	})

	t.Run("reintento con la misma clave", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/onboarding/complete", tok, key, onboardingCompletePayload(nil))
		// La respuesta guardada vuelve de jsonb: mismo contenido, otro formato.
		var first map[string]any
		_ = json.Unmarshal(firstBody, &first)
		a, _ := json.Marshal(first)
		b, _ := json.Marshal(body)
		if rec.Code != http.StatusCreated || rec.Header().Get("Idempotency-Replayed") != "true" || string(a) != string(b) {
			t.Fatalf("no repitió la respuesta: %d %s", rec.Code, rec.Body)
		}
	})

	t.Run("completar otra vez no cambia el perfil", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/onboarding/complete", tok, "0c0f0c0f-eeee-4000-8000-000000000002",
			onboardingCompletePayload(func(b map[string]any) {
				b["businessName"] = "Otro nombre"
				b["templateKey"] = "general_store"
				b["categories"] = []string{"Nueva"}
			}))
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		p := body["businessProfile"].(map[string]any)
		if p["businessName"] != "Mi Tienda" || p["templateKey"] != "clothing_footwear" || len(body["categories"].([]any)) != 2 {
			t.Fatalf("el perfil cambió: %v", body)
		}
	})

	errTok := token(t, onboardingErrorsUser, nil)
	for name, tc := range map[string]struct {
		mutate func(map[string]any)
		status int
		code   string
		field  string
	}{
		"nombre vacío":          {func(b map[string]any) { b["businessName"] = "   " }, 422, "invalid_business_name", "businessName"},
		"nombre largo":          {func(b map[string]any) { b["businessName"] = strings.Repeat("n", 121) }, 422, "invalid_business_name", "businessName"},
		"descripción larga":     {func(b map[string]any) { b["activityDescription"] = strings.Repeat("d", 501) }, 422, "invalid_activity_description", "activityDescription"},
		"plantilla inexistente": {func(b map[string]any) { b["templateKey"] = "no_existe" }, 422, "template_unavailable", "templateKey"},
		"sin plantilla":         {func(b map[string]any) { delete(b, "templateKey") }, 422, "template_unavailable", "templateKey"},
		"inventario inválido":   {func(b map[string]any) { b["inventoryMode"] = "otro" }, 422, "invalid_business_modes", "inventoryMode"},
		"sin variantes":         {func(b map[string]any) { delete(b, "tracksVariants") }, 422, "invalid_business_modes", "tracksVariants"},
		"venta inválida":        {func(b map[string]any) { b["salesMode"] = "" }, 422, "invalid_business_modes", "salesMode"},
		"entrega repetida":      {func(b map[string]any) { b["fulfillmentMethods"] = []string{"pickup", "pickup"} }, 422, "invalid_fulfillment_method", "fulfillmentMethods[1]"},
		"sin entrega":           {func(b map[string]any) { b["fulfillmentMethods"] = []string{} }, 422, "invalid_fulfillment_method", "fulfillmentMethods"},
		"sin categorías":        {func(b map[string]any) { b["categories"] = []string{} }, 422, "invalid_categories", "categories"},
		"categoría repetida":    {func(b map[string]any) { b["categories"] = []string{"Ropa", " ropa "} }, 422, "invalid_categories", "categories[1]"},
		"categoría vacía":       {func(b map[string]any) { b["categories"] = []string{"Ropa", "  "} }, 422, "invalid_categories", "categories[1]"},
		"campo desconocido":     {func(b map[string]any) { b["vocabulary"] = map[string]string{} }, 400, "invalid_body", ""},
	} {
		t.Run(name, func(t *testing.T) {
			// La misma clave en todos los casos: si un rechazo la guardara, el
			// siguiente caso recibiría 409 en lugar de su propio error.
			key := "0c0f0c0f-eeee-4000-8000-000000000100"
			rec, body := doWrite(t, http.MethodPost, "/v1/onboarding/complete", errTok, key, onboardingCompletePayload(tc.mutate))
			if rec.Code != tc.status || errCode(body) != tc.code {
				t.Fatalf("esperaba %d %s, obtuve %d %v", tc.status, tc.code, rec.Code, body)
			}
			if tc.field != "" && settingsField(body) != tc.field {
				t.Fatalf("esperaba field %q, obtuve %v", tc.field, body)
			}
			if settingsKeyStored(t, onboardingErrorsUser, key) {
				t.Fatal("un rechazo no debe guardar la clave")
			}
		})
	}

	t.Run("los rechazos y otra cuenta no tocan el perfil", func(t *testing.T) {
		if status, _, _ := onboardingStatus(t, onboardingErrorsUser); status != "pending" {
			t.Fatalf("el perfil con errores cambió: %s", status)
		}
		var n int
		if err := database.Pool.QueryRow(ctx, `select count(*) from public.categories where owner_id = $1`, onboardingErrorsUser).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Fatalf("se crearon %d categorías en la cuenta rechazada", n)
		}
	})

	t.Run("sin clave", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/onboarding/complete", errTok, "", onboardingCompletePayload(nil))
		if rec.Code != http.StatusBadRequest || errCode(body) != "idempotency_key_required" {
			t.Fatalf("esperaba 400 idempotency_key_required, obtuve %d %v", rec.Code, body)
		}
	})

	t.Run("cuenta suspendida", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/onboarding/complete", token(t, settingsSuspended, nil), "0c0f0c0f-eeee-4000-8000-000000000003", onboardingCompletePayload(nil))
		if rec.Code != http.StatusForbidden || errCode(body) != "account_inactive" {
			t.Fatalf("esperaba 403 account_inactive, obtuve %d %v", rec.Code, body)
		}
	})
}

func onboardingProfilePayload(mutate func(map[string]any)) string {
	body := map[string]any{
		"businessName":        " Tienda Renovada ",
		"activityDescription": "",
		"vocabulary": map[string]any{
			"purchaseSingular": " Lote ", "purchasePlural": "Lotes",
			"inventoryUnitSingular": "Prenda", "inventoryUnitPlural": "Prendas",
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

func TestOnboardingBusinessProfile(t *testing.T) {
	settingsSeed(t)
	settingsNewUser(t, onboardingPendingUser, true)
	settingsNewUser(t, onboardingCompletedUser, true)
	tok := token(t, onboardingCompletedUser, nil)
	ctx := context.Background()

	t.Run("sin configuración inicial es 409 onboarding_required", func(t *testing.T) {
		key := "0c0f0c0f-ffff-4000-8000-000000000001"
		rec, body := doWrite(t, http.MethodPut, "/v1/business-profile", token(t, onboardingPendingUser, nil), key, onboardingProfilePayload(nil))
		if rec.Code != http.StatusConflict || errCode(body) != "onboarding_required" {
			t.Fatalf("esperaba 409 onboarding_required, obtuve %d %v", rec.Code, body)
		}
		if settingsKeyStored(t, onboardingPendingUser, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
	})

	if rec, _ := doWrite(t, http.MethodPost, "/v1/onboarding/complete", tok, "0c0f0c0f-ffff-4000-8000-000000000002", onboardingCompletePayload(nil)); rec.Code != http.StatusCreated {
		t.Fatalf("no se pudo completar la configuración: %d %s", rec.Code, rec.Body)
	}

	t.Run("actualiza nombre, actividad y vocabulario", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPut, "/v1/business-profile", tok, "", onboardingProfilePayload(nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		p := body["businessProfile"].(map[string]any)
		vocabulary, _ := json.Marshal(p["vocabulary"])
		if p["businessName"] != "Tienda Renovada" || p["activityDescription"] != "" ||
			string(vocabulary) != `{"inventoryUnitPlural":"Prendas","inventoryUnitSingular":"Prenda","purchasePlural":"Lotes","purchaseSingular":"Lote"}` {
			t.Fatalf("perfil inesperado: %v", p)
		}
		var name string
		var activity *string
		var stored []byte
		if err := database.Pool.QueryRow(ctx, `select business_name, activity_description, vocabulary::text from public.business_profiles where owner_id = $1`,
			onboardingCompletedUser).Scan(&name, &activity, &stored); err != nil {
			t.Fatal(err)
		}
		var v map[string]string
		if err := json.Unmarshal(stored, &v); err != nil {
			t.Fatal(err)
		}
		if name != "Tienda Renovada" || activity != nil || v["purchaseSingular"] != "Lote" || v["inventoryUnitPlural"] != "Prendas" || len(v) != 4 {
			t.Fatalf("fila inesperada: %q %v %s", name, activity, stored)
		}
	})

	t.Run("reintento con la misma clave", func(t *testing.T) {
		key := "0c0f0c0f-ffff-4000-8000-000000000003"
		payload := onboardingProfilePayload(func(b map[string]any) { b["activityDescription"] = "Ropa usada" })
		first, _ := doWrite(t, http.MethodPut, "/v1/business-profile", tok, key, payload)
		second, _ := doWrite(t, http.MethodPut, "/v1/business-profile", tok, key, payload)
		if first.Code != http.StatusOK || second.Code != http.StatusOK || second.Header().Get("Idempotency-Replayed") != "true" {
			t.Fatalf("status %d y %d, repetida %q", first.Code, second.Code, second.Header().Get("Idempotency-Replayed"))
		}
	})

	for name, tc := range map[string]struct {
		mutate func(map[string]any)
		status int
		code   string
		field  string
	}{
		"nombre vacío":      {func(b map[string]any) { b["businessName"] = " " }, 422, "invalid_business_name", "businessName"},
		"descripción larga": {func(b map[string]any) { b["activityDescription"] = strings.Repeat("d", 501) }, 422, "invalid_activity_description", "activityDescription"},
		"sin vocabulario":   {func(b map[string]any) { delete(b, "vocabulary") }, 422, "invalid_vocabulary", "vocabulary"},
		"palabra ausente": {func(b map[string]any) {
			delete(b["vocabulary"].(map[string]any), "inventoryUnitPlural")
		}, 422, "invalid_vocabulary", "vocabulary.inventoryUnitPlural"},
		"palabra larga": {func(b map[string]any) {
			b["vocabulary"].(map[string]any)["purchasePlural"] = strings.Repeat("p", 41)
		}, 422, "invalid_vocabulary", "vocabulary.purchasePlural"},
		"palabra desconocida": {func(b map[string]any) {
			b["vocabulary"].(map[string]any)["otra"] = "x"
		}, 400, "invalid_body", ""},
	} {
		t.Run(name, func(t *testing.T) {
			key := "0c0f0c0f-ffff-4000-8000-000000000010"
			rec, body := doWrite(t, http.MethodPut, "/v1/business-profile", tok, key, onboardingProfilePayload(tc.mutate))
			if rec.Code != tc.status || errCode(body) != tc.code {
				t.Fatalf("esperaba %d %s, obtuve %d %v", tc.status, tc.code, rec.Code, body)
			}
			if tc.field != "" && settingsField(body) != tc.field {
				t.Fatalf("esperaba field %q, obtuve %v", tc.field, body)
			}
			if settingsKeyStored(t, onboardingCompletedUser, key) {
				t.Fatal("un rechazo no debe guardar la clave")
			}
		})
	}

	t.Run("no cambia el perfil de otra cuenta", func(t *testing.T) {
		var name *string
		if err := database.Pool.QueryRow(ctx, `select business_name from public.business_profiles where owner_id = $1`, onboardingPendingUser).Scan(&name); err != nil {
			t.Fatal(err)
		}
		if name != nil {
			t.Fatalf("la otra cuenta cambió: %q", *name)
		}
	})

	t.Run("cuenta suspendida", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPut, "/v1/business-profile", token(t, settingsSuspended, nil), "", onboardingProfilePayload(nil))
		if rec.Code != http.StatusForbidden || errCode(body) != "account_inactive" {
			t.Fatalf("esperaba 403 account_inactive, obtuve %d %v", rec.Code, body)
		}
	})
}
