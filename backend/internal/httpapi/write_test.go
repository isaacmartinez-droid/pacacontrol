package httpapi_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"testing"
)

const (
	writeOwner     = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
	writeOther     = "ffffffff-ffff-4fff-8fff-ffffffffffff"
	writeSuspended = "abababab-abab-4bab-8bab-abababababab"
)

var seedWritesOnce sync.Once

func seedWrites(t *testing.T) {
	t.Helper()
	seedWritesOnce.Do(func() {
		ctx := context.Background()
		if _, err := database.Pool.Exec(ctx, `insert into auth.users (id) values ($1), ($2), ($3)`, writeOwner, writeOther, writeSuspended); err != nil {
			t.Fatal(err)
		}
		if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id in ($1, $2)`, writeOwner, writeOther); err != nil {
			t.Fatal(err)
		}
	})
}

func doWrite(t *testing.T, method, path, bearer, key, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+bearer)
	req.Header.Set("Content-Type", "application/json")
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec, out
}

func errCode(body map[string]any) any {
	if e, ok := body["error"].(map[string]any); ok {
		return e["code"]
	}
	return nil
}

func countCustomers(t *testing.T, owner, name string) int {
	t.Helper()
	var n int
	if err := database.Pool.QueryRow(context.Background(), `select count(*) from public.customers where owner_id = $1 and name = $2`, owner, name).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestCreateCustomer(t *testing.T) {
	seedWrites(t)
	tok := token(t, writeOwner, nil)

	t.Run("crea y devuelve el detalle", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/customers", tok, "10000000-0000-4000-8000-000000000001",
			`{"name":"  Ana   López ","phone":" 8888-0000 ","isPriority":true}`)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		if body["name"] != "Ana López" || body["phone"] != "8888-0000" || body["priority"] != true || body["id"] == "" {
			t.Fatalf("detalle inesperado: %v", body)
		}
		if rec.Header().Get("Idempotency-Replayed") != "" {
			t.Error("la primera respuesta no es una repetición")
		}
	})

	t.Run("reintento con la misma clave no duplica", func(t *testing.T) {
		key, payload := "10000000-0000-4000-8000-000000000002", `{"name":"Reintento"}`
		first, b1 := doWrite(t, http.MethodPost, "/v1/customers", tok, key, payload)
		second, b2 := doWrite(t, http.MethodPost, "/v1/customers", tok, key, payload)
		if first.Code != http.StatusCreated || second.Code != http.StatusCreated {
			t.Fatalf("status %d y %d", first.Code, second.Code)
		}
		if second.Header().Get("Idempotency-Replayed") != "true" || b1["id"] != b2["id"] {
			t.Fatalf("no repitió la respuesta: %v / %v", b1, b2)
		}
		if n := countCustomers(t, writeOwner, "Reintento"); n != 1 {
			t.Fatalf("hay %d clientes; debía haber 1", n)
		}
	})

	t.Run("misma clave con otros datos es 409", func(t *testing.T) {
		key := "10000000-0000-4000-8000-000000000003"
		doWrite(t, http.MethodPost, "/v1/customers", tok, key, `{"name":"Original"}`)
		rec, body := doWrite(t, http.MethodPost, "/v1/customers", tok, key, `{"name":"Cambiado"}`)
		if rec.Code != http.StatusConflict || errCode(body) != "idempotency_key_reused" {
			t.Fatalf("esperaba 409 idempotency_key_reused, obtuve %d %v", rec.Code, body)
		}
		if countCustomers(t, writeOwner, "Cambiado") != 0 {
			t.Fatal("no debía crear el segundo cliente")
		}
	})

	t.Run("un rechazo no consume la clave", func(t *testing.T) {
		key := "10000000-0000-4000-8000-000000000004"
		rec, body := doWrite(t, http.MethodPost, "/v1/customers", tok, key, `{"name":"   "}`)
		e, _ := body["error"].(map[string]any)
		if rec.Code != http.StatusUnprocessableEntity || errCode(body) != "invalid_customer" || e["field"] != "name" {
			t.Fatalf("esperaba 422 invalid_customer en name, obtuve %d %v", rec.Code, body)
		}
		// Corregido, el mismo intento debe poder guardarse: el rechazo no se guardó.
		var n int
		if err := database.Pool.QueryRow(context.Background(), `select count(*) from public.api_idempotency_keys where key = $1`, key).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Fatal("un rechazo no debe guardar la clave")
		}
	})

	t.Run("la clave es por cuenta", func(t *testing.T) {
		key, payload := "10000000-0000-4000-8000-000000000005", `{"name":"Compartida"}`
		a, _ := doWrite(t, http.MethodPost, "/v1/customers", tok, key, payload)
		b, _ := doWrite(t, http.MethodPost, "/v1/customers", token(t, writeOther, nil), key, payload)
		if a.Code != http.StatusCreated || b.Code != http.StatusCreated || b.Header().Get("Idempotency-Replayed") != "" {
			t.Fatalf("cada cuenta debe crear el suyo: %d %d %q", a.Code, b.Code, b.Header().Get("Idempotency-Replayed"))
		}
		if countCustomers(t, writeOther, "Compartida") != 1 || countCustomers(t, writeOwner, "Compartida") != 1 {
			t.Fatal("cada cuenta debía tener su cliente")
		}
	})

	t.Run("intentos simultáneos crean uno solo", func(t *testing.T) {
		key, payload := "10000000-0000-4000-8000-000000000006", `{"name":"Simultáneo"}`
		var wg sync.WaitGroup
		codes := make([]int, 8)
		for i := range codes {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				rec, _ := doWrite(t, http.MethodPost, "/v1/customers", tok, key, payload)
				codes[i] = rec.Code
			}(i)
		}
		wg.Wait()
		for _, c := range codes {
			if c != http.StatusCreated {
				t.Fatalf("todos debían recibir 201: %v", codes)
			}
		}
		if n := countCustomers(t, writeOwner, "Simultáneo"); n != 1 {
			t.Fatalf("hay %d clientes; debía haber 1", n)
		}
	})

	for name, tc := range map[string]struct {
		key, body string
		status    int
		code      string
	}{
		"sin clave":          {"", `{"name":"X"}`, 400, "idempotency_key_required"},
		"clave inválida":     {"no-es-uuid", `{"name":"X"}`, 400, "idempotency_key_required"},
		"campo desconocido":  {"10000000-0000-4000-8000-000000000007", `{"name":"X","owner_id":"x"}`, 400, "invalid_body"},
		"JSON roto":          {"10000000-0000-4000-8000-000000000008", `{"name":`, 400, "invalid_body"},
		"dos objetos":        {"10000000-0000-4000-8000-000000000009", `{"name":"X"}{"name":"Y"}`, 400, "invalid_body"},
		"teléfono muy largo": {"10000000-0000-4000-8000-00000000000a", `{"name":"X","phone":"` + strings.Repeat("9", 31) + `"}`, 422, "invalid_customer"},
	} {
		t.Run(name, func(t *testing.T) {
			rec, body := doWrite(t, http.MethodPost, "/v1/customers", tok, tc.key, tc.body)
			if rec.Code != tc.status || errCode(body) != tc.code {
				t.Fatalf("esperaba %d %s, obtuve %d %v", tc.status, tc.code, rec.Code, body)
			}
		})
	}

	t.Run("cuenta suspendida", func(t *testing.T) {
		rec, body := doWrite(t, http.MethodPost, "/v1/customers", token(t, writeSuspended, nil), "10000000-0000-4000-8000-00000000000b", `{"name":"X"}`)
		if rec.Code != http.StatusForbidden || errCode(body) != "account_inactive" {
			t.Fatalf("esperaba 403 account_inactive, obtuve %d %v", rec.Code, body)
		}
	})
}

// Cada raise exception con texto fijo de las funciones vigentes debe estar en
// spec/errores-sql.json; si no, la API respondería business_rule genérico.
func TestErrorCatalogCoversDatabaseExceptions(t *testing.T) {
	ctx := context.Background()
	rows, err := database.Pool.Query(ctx, `select p.proname, pg_get_functiondef(p.oid)
		from pg_proc p join pg_namespace n on n.oid = p.pronamespace
		where n.nspname = 'public' and p.prokind = 'f' and p.prolang = (select oid from pg_language where lanname = 'plpgsql')`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	raise := regexp.MustCompile(`(?i)raise\s+exception\s+'((?:[^']|'')*)'`)
	var messages []string
	for rows.Next() {
		var name, def string
		if err := rows.Scan(&name, &def); err != nil {
			t.Fatal(err)
		}
		for _, m := range raise.FindAllStringSubmatch(def, -1) {
			// En PL/pgSQL "%%" es un % literal y "%" un valor variable.
			msg := strings.ReplaceAll(m[1], "''", "'")
			const literal = "\x00"
			msg = strings.ReplaceAll(msg, "%%", literal)
			msg = strings.ReplaceAll(strings.ReplaceAll(msg, "%", "{}"), literal, "%")
			messages = append(messages, msg)
		}
	}
	if len(messages) < 100 {
		t.Fatalf("solo se encontraron %d mensajes; la extracción falló", len(messages))
	}
	var catalog struct {
		Errors []struct {
			Message string `json:"message"`
		} `json:"errors"`
	}
	raw, err := readSpecFile("errores-sql.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &catalog); err != nil {
		t.Fatal(err)
	}
	known := map[string]bool{}
	for _, e := range catalog.Errors {
		known[e.Message] = true
	}
	for _, m := range messages {
		if !known[m] {
			t.Errorf("mensaje SQL sin código en errores-sql.json: %q", m)
		}
	}
}

func readSpecFile(name string) ([]byte, error) {
	_, here, _, _ := runtime.Caller(0)
	return os.ReadFile(filepath.Join(filepath.Dir(here), "..", "..", "spec", name))
}
