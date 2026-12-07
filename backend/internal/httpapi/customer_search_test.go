package httpapi_test

import (
	"context"
	"net/http"
	"net/url"
	"sort"
	"testing"
)

const searchOwner = "5ea5c400-0000-4000-8000-000000000001"

// En el celular casi nadie escribe tildes: "maria" debe encontrar "María".
func TestCustomerSearchIgnoresAccents(t *testing.T) {
	ctx := context.Background()
	if _, err := database.Pool.Exec(ctx, `insert into auth.users (id) values ($1)`, searchOwner); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id = $1`, searchOwner); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Pool.Exec(ctx, `insert into public.customers (owner_id, name, phone) values
		($1, 'María Núñez', '8888-1234'), ($1, 'Mario Pérez', null), ($1, 'Pedro Díaz', null)`, searchOwner); err != nil {
		t.Fatal(err)
	}
	tok := token(t, searchOwner, nil)
	names := func(q string) []string {
		t.Helper()
		rec, body := do(t, http.MethodGet, "/v1/customers?q="+url.QueryEscape(q), tok)
		if rec.Code != http.StatusOK {
			t.Fatalf("q=%q: status %d %s", q, rec.Code, rec.Body)
		}
		var out []string
		for _, it := range body["items"].([]any) {
			out = append(out, it.(map[string]any)["name"].(string))
		}
		// El orden depende de la intercalación de la base: aquí solo importa
		// qué clientes aparecen.
		sort.Strings(out)
		return out
	}
	for q, want := range map[string][]string{
		"maria":   {"María Núñez"},
		"MARÍA":   {"María Núñez"},
		"nunez":   {"María Núñez"},
		"núñez":   {"María Núñez"},
		"perez":   {"Mario Pérez"},
		"mari":    {"María Núñez", "Mario Pérez"},
		"1234":    {"María Núñez"},
		"díaz":    {"Pedro Díaz"},
		"x_y%":    nil, // los comodines siguen siendo texto literal
		"rodrigo": nil,
	} {
		got := names(q)
		sort.Strings(want)
		if len(got) != len(want) {
			t.Errorf("q=%q: obtuve %v, esperaba %v", q, got, want)
			continue
		}
		for i := range want {
			if got[i] != want[i] {
				t.Errorf("q=%q: obtuve %v, esperaba %v", q, got, want)
				break
			}
		}
	}
}
