package httpapi_test

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/auth"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/httpapi"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/testdb"
)

const (
	supabaseURL = "http://127.0.0.1:54321"
	jwtSecret   = "secreto-de-pruebas-de-al-menos-32-caracteres"
	ownerA      = "11111111-1111-4111-8111-111111111111"
	ownerB      = "22222222-2222-4222-8222-222222222222"
)

var (
	database *db.DB
	handler  http.Handler
)

func TestMain(m *testing.M) {
	os.Exit(func() int {
		ctx := context.Background()
		pg, err := testdb.Start(ctx)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		defer pg.Stop()
		database, err = db.Open(ctx, pg.URL)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		defer database.Close()
		if err := seed(ctx); err != nil {
			fmt.Fprintln(os.Stderr, "seed:", err)
			return 1
		}
		verifier, err := auth.NewVerifier(ctx, auth.Options{SupabaseURL: supabaseURL, HS256Secret: jwtSecret, DisableJWKS: true})
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		handler = httpapi.New(database, verifier, slog.New(slog.NewTextHandler(io.Discard, nil)), []string{"http://localhost:5173"}).Handler()
		return m.Run()
	}())
}

// seed crea dos cuentas activas como lo haría Supabase Auth.
func seed(ctx context.Context) error {
	if _, err := database.Pool.Exec(ctx, `
		insert into auth.users (id, raw_user_meta_data) values
		  ($1, '{"display_name":"Tienda A"}'), ($2, '{"display_name":"Tienda B"}')`, ownerA, ownerB); err != nil {
		return err
	}
	// Las cuentas nuevas nacen suspendidas hasta que el administrador las aprueba.
	_, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active'`)
	return err
}

func token(t *testing.T, sub string, mutate func(jwt.MapClaims)) string {
	t.Helper()
	claims := jwt.MapClaims{
		"sub": sub, "aud": "authenticated", "role": "authenticated",
		"iss": supabaseURL + "/auth/v1", "exp": time.Now().Add(time.Hour).Unix(),
	}
	if mutate != nil {
		mutate(claims)
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(jwtSecret))
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func do(t *testing.T, method, path, bearer string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, nil)
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return rec, body
}

func TestHealth(t *testing.T) {
	rec, _ := do(t, http.MethodGet, "/healthz", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
}

func TestMeRequiresValidToken(t *testing.T) {
	cases := map[string]string{
		"sin token":      "",
		"basura":         "abc.def.ghi",
		"vencido":        token(t, ownerA, func(c jwt.MapClaims) { c["exp"] = time.Now().Add(-time.Hour).Unix() }),
		"otra audiencia": token(t, ownerA, func(c jwt.MapClaims) { c["aud"] = "anon" }),
		"otro emisor":    token(t, ownerA, func(c jwt.MapClaims) { c["iss"] = "https://malicioso.example/auth/v1" }),
	}
	for name, tok := range cases {
		t.Run(name, func(t *testing.T) {
			rec, body := do(t, http.MethodGet, "/v1/me", tok)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("esperaba 401, obtuve %d", rec.Code)
			}
			if body["error"].(map[string]any)["code"] != "unauthorized" {
				t.Fatalf("cuerpo inesperado: %v", body)
			}
		})
	}
}

func TestMeReturnsOwnProfileOnly(t *testing.T) {
	for _, tc := range []struct{ sub, name string }{{ownerA, "Tienda A"}, {ownerB, "Tienda B"}} {
		rec, body := do(t, http.MethodGet, "/v1/me", token(t, tc.sub, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		if body["id"] != tc.sub || body["displayName"] != tc.name || body["accessStatus"] != "active" {
			t.Fatalf("perfil inesperado para %s: %v", tc.sub, body)
		}
		if body["business"] == nil {
			t.Fatalf("falta el negocio: %v", body)
		}
	}
}

func TestMeUnknownUserIs404(t *testing.T) {
	rec, _ := do(t, http.MethodGet, "/v1/me", token(t, "33333333-3333-4333-8333-333333333333", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("esperaba 404, obtuve %d", rec.Code)
	}
}

// La identidad debe ser local a la transacción: tras una petición, la
// conexión del pool no puede seguir actuando como el usuario anterior.
func TestIdentityDoesNotLeakAcrossPooledConnections(t *testing.T) {
	ctx := context.Background()
	do(t, http.MethodGet, "/v1/me", token(t, ownerA, nil))
	var role, sub string
	if err := database.Pool.QueryRow(ctx, `select current_user, coalesce(current_setting('request.jwt.claim.sub', true), '')`).Scan(&role, &sub); err != nil {
		t.Fatal(err)
	}
	if role != "postgres" || sub != "" {
		t.Fatalf("la identidad se filtró al pool: role=%q sub=%q", role, sub)
	}
}

func TestRLSIsolatesBusinesses(t *testing.T) {
	ctx := context.Background()
	if _, err := database.Pool.Exec(ctx, `insert into public.customers (owner_id, name) values ($1, 'Clienta de B')`, ownerB); err != nil {
		t.Fatal(err)
	}
	count := func(owner string) int {
		var n int
		err := database.AsUser(ctx, owner, db.ReadOnly, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `select count(*) from public.customers`).Scan(&n)
		})
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(ownerA); n != 0 {
		t.Fatalf("la cuenta A ve %d clientes de B", n)
	}
	// Control: sin esto la prueba pasaría aunque la consulta no viera nada.
	if n := count(ownerB); n != 1 {
		t.Fatalf("la cuenta B debería ver su cliente, ve %d", n)
	}
}
