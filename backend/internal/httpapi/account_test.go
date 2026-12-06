package httpapi_test

import (
	"context"
	"net/http"
	"testing"
)

const (
	legalPending = "1e9a1000-0000-4000-8000-000000000001" // suspendida: recién creada
	legalActive  = "1e9a1000-0000-4000-8000-000000000002"
)

func TestAcceptLegalTerms(t *testing.T) {
	ctx := context.Background()
	if _, err := database.Pool.Exec(ctx, `insert into auth.users (id) values ($1), ($2)`, legalPending, legalActive); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id = $1`, legalActive); err != nil {
		t.Fatal(err)
	}

	t.Run("una cuenta aún no aprobada puede aceptar", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/me/legal-acceptance", token(t, legalPending, nil), "",
			`{"termsVersion":" 2026-09-11 ","privacyVersion":"2026-09-11"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		if body["legalTermsVersion"] != "2026-09-11" || body["privacyVersion"] != "2026-09-11" || body["termsAcceptedAt"] == nil {
			t.Fatalf("perfil inesperado: %v", body)
		}
		if body["accessStatus"] != "suspended" {
			t.Fatalf("aceptar no debe activar la cuenta: %v", body["accessStatus"])
		}
	})

	t.Run("repetir es inofensivo", func(t *testing.T) {
		for i := 0; i < 2; i++ {
			rec, _ := doWrite(t, http.MethodPost, "/v1/me/legal-acceptance", token(t, legalActive, nil), "",
				`{"termsVersion":"v2","privacyVersion":"v2"}`)
			if rec.Code != http.StatusOK {
				t.Fatalf("intento %d: status %d", i, rec.Code)
			}
		}
	})

	for name, tc := range map[string]struct {
		body   string
		status int
		code   string
	}{
		"versión vacía":     {`{"termsVersion":"  ","privacyVersion":"v1"}`, 422, "invalid_legal_version"},
		"falta privacidad":  {`{"termsVersion":"v1"}`, 422, "invalid_legal_version"},
		"campo desconocido": {`{"termsVersion":"v1","privacyVersion":"v1","accessStatus":"active"}`, 400, "invalid_body"},
	} {
		t.Run(name, func(t *testing.T) {
			rec, body := doWrite(t, http.MethodPost, "/v1/me/legal-acceptance", token(t, legalActive, nil), "", tc.body)
			if rec.Code != tc.status || errCode(body) != tc.code {
				t.Fatalf("esperaba %d %s, obtuve %d %v", tc.status, tc.code, rec.Code, body)
			}
		})
	}
}

func TestBusinessTemplates(t *testing.T) {
	seedDashboardOnce(t)
	rec, body := do(t, http.MethodGet, "/v1/business-templates", token(t, dashOwner, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	items := body["items"].([]any)
	byKey := map[string]map[string]any{}
	for _, it := range items {
		m := it.(map[string]any)
		byKey[m["key"].(string)] = m
	}
	store, ok := byKey["general_store"]
	if !ok || len(byKey) < 5 {
		t.Fatalf("faltan plantillas: %v", byKey)
	}
	if cats := store["suggestedCategories"].([]any); len(cats) != 3 || cats[0] != "Abarrotes" {
		t.Errorf("categorías sugeridas: %v", cats)
	}
	if voc := store["vocabulary"].(map[string]any); voc["purchaseSingular"] != "Compra" {
		t.Errorf("vocabulario: %v", voc)
	}
	if manual := byKey["manual"]; len(manual["suggestedCategories"].([]any)) != 0 {
		t.Errorf("manual no sugiere categorías: %v", manual)
	}
	if rec, _ := do(t, http.MethodGet, "/v1/business-templates", token(t, dashSuspended, nil)); rec.Code != http.StatusForbidden {
		t.Errorf("cuenta suspendida: esperaba 403, obtuve %d", rec.Code)
	}
}
