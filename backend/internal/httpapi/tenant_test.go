package httpapi_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Fase C, paso C1: cada cuenta tiene su negocio (tenant.id = owner_id) y la
// API resuelve el negocio activo con X-Tenant-Id.

const (
	tenantA       = "7e7e7e00-0000-4000-8000-00000000000a"
	tenantB       = "7e7e7e00-0000-4000-8000-00000000000b"
	tenantDeleted = "7e7e7e00-0000-4000-8000-00000000000d"
)

func doTenant(t *testing.T, method, path, bearer, tenant, key, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+bearer)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if tenant != "" {
		req.Header.Set("X-Tenant-Id", tenant)
	}
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec, out
}

func TestTenants(t *testing.T) {
	ctx := context.Background()
	if _, err := database.Pool.Exec(ctx, `insert into auth.users (id) values ($1), ($2), ($3)`, tenantA, tenantB, tenantDeleted); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id in ($1, $2)`, tenantA, tenantB); err != nil {
		t.Fatal(err)
	}
	tokA := token(t, tenantA, nil)

	t.Run("una cuenta nueva nace con su negocio, su membresía y su sucursal", func(t *testing.T) {
		var name, role, location string
		var isDefault bool
		err := database.Pool.QueryRow(ctx, `
			select t.name, m.role, l.name, l.is_default
			from public.tenants t
			join public.memberships m on m.tenant_id = t.id and m.user_id = t.id
			join public.locations l on l.tenant_id = t.id
			where t.id = $1`, tenantA).Scan(&name, &role, &location, &isDefault)
		if err != nil {
			t.Fatal(err)
		}
		if role != "owner" || location != "Principal" || !isDefault {
			t.Fatalf("negocio inicial inesperado: %q %q %q %v", name, role, location, isDefault)
		}
	})

	t.Run("/v1/me lista el negocio propio", func(t *testing.T) {
		rec, body := doTenant(t, http.MethodGet, "/v1/me", tokA, "", "", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		list := body["memberships"].([]any)
		if len(list) != 1 {
			t.Fatalf("membresías: %v", list)
		}
		m := list[0].(map[string]any)
		if m["tenantId"] != tenantA || m["role"] != "owner" || m["currency"] != "NIO" ||
			m["timezone"] != "America/Managua" || m["country"] != "NI" || m["defaultLocationId"] == nil {
			t.Fatalf("membresía inesperada: %v", m)
		}
	})

	t.Run("el nombre del negocio sigue al perfil del negocio", func(t *testing.T) {
		if _, err := database.Pool.Exec(ctx, `update public.business_profiles set business_name = 'Tienda Ana' where owner_id = $1`, tenantA); err != nil {
			t.Fatal(err)
		}
		var name string
		if err := database.Pool.QueryRow(ctx, `select name from public.tenants where id = $1`, tenantA).Scan(&name); err != nil {
			t.Fatal(err)
		}
		if name != "Tienda Ana" {
			t.Fatalf("nombre: %q", name)
		}
	})

	t.Run("lo que escriben las funciones actuales recibe tenant_id", func(t *testing.T) {
		rec, body := doTenant(t, http.MethodPost, "/v1/customers", tokA, "", "7e7e7e00-0000-4000-8000-0000000000c1", `{"name":"Cliente C1"}`)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		var tenant string
		if err := database.Pool.QueryRow(ctx, `select tenant_id::text from public.customers where id = $1`, body["id"]).Scan(&tenant); err != nil {
			t.Fatal(err)
		}
		if tenant != tenantA {
			t.Fatalf("tenant_id = %s", tenant)
		}
	})

	for name, tc := range map[string]struct {
		tenant string
		status int
		code   string
	}{
		"sin cabecera y un solo negocio":     {"", 200, ""},
		"cabecera con el negocio propio":     {tenantA, 200, ""},
		"cabecera en mayúsculas":             {strings.ToUpper(tenantA), 200, ""},
		"negocio ajeno":                      {tenantB, 403, "tenant_forbidden"},
		"negocio inexistente":                {"7e7e7e00-0000-4000-8000-0000000000ff", 403, "tenant_forbidden"},
		"cabecera mal formada":               {"no-es-un-uuid", 400, "invalid_tenant"},
		"cabecera que intenta inyectar algo": {"' or 1=1 --", 400, "invalid_tenant"},
	} {
		t.Run(name, func(t *testing.T) {
			rec, body := doTenant(t, http.MethodGet, "/v1/customers", tokA, tc.tenant, "", "")
			if rec.Code != tc.status || (tc.code != "" && errCode(body) != tc.code) {
				t.Fatalf("esperaba %d %s, obtuve %d %s", tc.status, tc.code, rec.Code, rec.Body)
			}
		})
	}

	t.Run("una escritura a un negocio ajeno no deja nada", func(t *testing.T) {
		rec, body := doTenant(t, http.MethodPost, "/v1/customers", tokA, tenantB, "7e7e7e00-0000-4000-8000-0000000000c2", `{"name":"Intruso C1"}`)
		if rec.Code != http.StatusForbidden || errCode(body) != "tenant_forbidden" {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		if n := countCustomers(t, tenantA, "Intruso C1") + countCustomers(t, tenantB, "Intruso C1"); n != 0 {
			t.Fatalf("se creó %d clientes", n)
		}
	})

	t.Run("enviar o no la cabecera del mismo negocio repite la misma operación", func(t *testing.T) {
		const key = "7e7e7e00-0000-4000-8000-0000000000c3"
		first, b1 := doTenant(t, http.MethodPost, "/v1/customers", tokA, "", key, `{"name":"Repetido C1"}`)
		second, b2 := doTenant(t, http.MethodPost, "/v1/customers", tokA, tenantA, key, `{"name":"Repetido C1"}`)
		if first.Code != http.StatusCreated || second.Code != http.StatusCreated || b1["id"] != b2["id"] {
			t.Fatalf("esperaba la misma respuesta: %d %v / %d %v", first.Code, b1, second.Code, b2)
		}
		if second.Header().Get("Idempotency-Replayed") != "true" {
			t.Fatal("la segunda debía ser una repetición")
		}
	})

	t.Run("con dos negocios hay que elegir", func(t *testing.T) {
		// En C1 no hay invitaciones; la membresía se crea directo en la base.
		if _, err := database.Pool.Exec(ctx, `insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'cashier')`, tenantB, tenantA); err != nil {
			t.Fatal(err)
		}
		defer database.Pool.Exec(ctx, `delete from public.memberships where tenant_id = $1 and user_id = $2`, tenantB, tenantA) //nolint:errcheck

		rec, body := doTenant(t, http.MethodGet, "/v1/customers", tokA, "", "", "")
		if rec.Code != http.StatusBadRequest || errCode(body) != "tenant_required" {
			t.Fatalf("sin cabecera: %d %s", rec.Code, rec.Body)
		}
		for _, tenant := range []string{tenantA, tenantB} {
			if rec, _ := doTenant(t, http.MethodGet, "/v1/customers", tokA, tenant, "", ""); rec.Code != http.StatusOK {
				t.Fatalf("con %s: %d %s", tenant, rec.Code, rec.Body)
			}
		}
		_, me := doTenant(t, http.MethodGet, "/v1/me", tokA, "", "", "")
		list := me["memberships"].([]any)
		if len(list) != 2 || list[0].(map[string]any)["tenantId"] != tenantA || list[1].(map[string]any)["role"] != "cashier" {
			t.Fatalf("el negocio propio va primero: %v", list)
		}
		// Una membresía revocada deja de contar.
		if _, err := database.Pool.Exec(ctx, `update public.memberships set status = 'revoked' where tenant_id = $1 and user_id = $2`, tenantB, tenantA); err != nil {
			t.Fatal(err)
		}
		if rec, _ := doTenant(t, http.MethodGet, "/v1/customers", tokA, tenantB, "", ""); rec.Code != http.StatusForbidden {
			t.Fatalf("membresía revocada: %d", rec.Code)
		}
		if rec, _ := doTenant(t, http.MethodGet, "/v1/customers", tokA, "", "", ""); rec.Code != http.StatusOK {
			t.Fatalf("vuelve a tener un solo negocio: %d", rec.Code)
		}
	})

	t.Run("current_tenant_id respeta la membresía", func(t *testing.T) {
		tx, err := database.Pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx) //nolint:errcheck
		var own, foreign *string
		if err := tx.QueryRow(ctx, `select set_config('role', 'authenticated', true), set_config('request.jwt.claim.sub', $1, true)`, tenantA).Scan(new(string), new(string)); err != nil {
			t.Fatal(err)
		}
		// Sin app.tenant_id (la app con Supabase directo): el negocio propio.
		if err := tx.QueryRow(ctx, `select public.current_tenant_id()::text`).Scan(&own); err != nil {
			t.Fatal(err)
		}
		if err := tx.QueryRow(ctx, `select set_config('app.tenant_id', $1, true), public.current_tenant_id()::text`, tenantB).Scan(new(string), &foreign); err != nil {
			t.Fatal(err)
		}
		if own == nil || *own != tenantA || foreign != nil {
			t.Fatalf("propio=%v ajeno=%v", own, foreign)
		}
		// RLS: solo se ven los negocios propios.
		var visible int
		if err := tx.QueryRow(ctx, `select count(*) from public.tenants`).Scan(&visible); err != nil {
			t.Fatal(err)
		}
		if visible != 1 {
			t.Fatalf("ve %d negocios", visible)
		}
	})

	t.Run("borrar la cuenta borra su negocio", func(t *testing.T) {
		if _, err := database.Pool.Exec(ctx, `delete from auth.users where id = $1`, tenantDeleted); err != nil {
			t.Fatal(err)
		}
		var n int
		if err := database.Pool.QueryRow(ctx, `select (select count(*) from public.tenants where id = $1) + (select count(*) from public.locations where tenant_id = $1)`, tenantDeleted).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Fatalf("quedaron %d filas", n)
		}
	})
}

// Todas las filas de negocio deben tener tenant_id = owner_id en C1, también
// las que crearon las demás pruebas por las funciones SQL de siempre.
func TestTenantIDMatchesOwnerEverywhere(t *testing.T) {
	seedDashboardOnce(t)
	ctx := context.Background()
	for _, table := range []string{
		"bale_other_expense_items", "bales", "business_history", "business_profiles",
		"business_settings", "cash_reconciliations", "categories", "customers",
		"daily_summaries", "damaged_products", "expenses", "monthly_expense_commitments",
		"sale_additional_payments", "sales",
	} {
		var bad int
		if err := database.Pool.QueryRow(ctx, `select count(*) from public.`+table+` where tenant_id is distinct from owner_id`).Scan(&bad); err != nil {
			t.Fatalf("%s: %v", table, err)
		}
		if bad != 0 {
			t.Errorf("%s: %d filas con tenant_id distinto de owner_id", table, bad)
		}
	}
	var orphans int
	if err := database.Pool.QueryRow(ctx, `select count(*) from public.profiles p where not exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.id and m.role = 'owner')`).Scan(&orphans); err != nil {
		t.Fatal(err)
	}
	if orphans != 0 {
		t.Errorf("%d cuentas sin negocio propio", orphans)
	}
}
