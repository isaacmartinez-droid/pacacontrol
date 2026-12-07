// Comando devserver: la API real con un Postgres temporal, el esquema de
// supabase/migrations y un negocio de demostración. Solo para desarrollo:
// no se conecta a Supabase y los datos se borran al cerrar.
//
//	go run ./cmd/devserver
//
// Imprime un token de prueba para usar como "Authorization: Bearer <token>".
package main

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/auth"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/httpapi"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/testdb"
)

const (
	devIssuerBase = "http://127.0.0.1:54321"
	// Secreto solo de desarrollo: el servidor nunca usa JWKS ni Supabase.
	devSecret = "devserver-secreto-local-no-usar-en-produccion"
	demoUser  = "d0d0d0d0-0000-4000-8000-000000000001"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	addr := "127.0.0.1:8080"
	if v := os.Getenv("API_ADDR"); v != "" {
		addr = v
	}

	fmt.Println("Arrancando Postgres temporal y aplicando migraciones…")
	pg, err := testdb.Start(ctx)
	if err != nil {
		return err
	}
	defer pg.Stop()
	database, err := db.Open(ctx, pg.URL)
	if err != nil {
		return err
	}
	defer database.Close()
	if err := seedDemo(ctx, database); err != nil {
		return fmt.Errorf("datos de demostración: %w", err)
	}
	verifier, err := auth.NewVerifier(ctx, auth.Options{SupabaseURL: devIssuerBase, HS256Secret: devSecret, DisableJWKS: true})
	if err != nil {
		return err
	}
	tok, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sub": demoUser, "aud": "authenticated", "role": "authenticated",
		"iss": devIssuerBase + "/auth/v1", "exp": time.Now().Add(7 * 24 * time.Hour).Unix(),
	}).SignedString([]byte(devSecret))
	if err != nil {
		return err
	}

	log := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelWarn}))
	origins := []string{"http://localhost:5173", "http://127.0.0.1:5173", "http://127.0.0.1:5174", "http://localhost:5174"}
	srv := &http.Server{Addr: addr, Handler: httpapi.New(database, verifier, log, origins).Handler(), ReadHeaderTimeout: 5 * time.Second}
	go func() { <-ctx.Done(); srv.Shutdown(context.Background()) }() //nolint:errcheck

	fmt.Printf("\nAPI de desarrollo en http://%s\nToken de la cuenta demo (7 días):\n%s\n\nCtrl+C para salir (los datos se borran).\n", addr, tok)
	if err := srv.ListenAndServe(); err != http.ErrServerClosed {
		return err
	}
	return nil
}

// seedDemo crea un negocio con una compra, ventas en distintos estados y un
// gasto, usando las funciones SQL reales.
func seedDemo(ctx context.Context, database *db.DB) error {
	if _, err := database.Pool.Exec(ctx, `insert into auth.users (id, raw_user_meta_data) values ($1, '{"display_name":"Tienda Demo"}')`, demoUser); err != nil {
		return err
	}
	if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id = $1`, demoUser); err != nil {
		return err
	}
	return database.AsUser(ctx, demoUser, db.ReadWrite, func(tx pgx.Tx) error {
		item := func(category string, qty, price int) string {
			return fmt.Sprintf(`(select jsonb_build_array(jsonb_build_object('category_id', bi.category_id, 'bale_inventory_id', bi.id,
				'price_lines', jsonb_build_array(jsonb_build_object('quantity', %d, 'unit_price', %d))))
				from public.bale_inventory bi join public.categories c on c.id = bi.category_id where c.name = '%s')`, qty, price, category)
		}
		steps := []string{
			`select public.complete_business_onboarding('Tienda Demo', 'clothing_footwear', 'batches', false, 'both',
			   array['pickup','delivery'], array['Blusas','Pantalones','Vestidos'], 'Negocio de demostración')`,
			`insert into public.bales (purchase_cost, transport_cost, received_pieces, target_profit_amount) values (6000, 400, 120, 3000)`,
			`insert into public.bale_inventory (bale_id, category_id, received_quantity)
			 select b.id, c.id, 40 from public.bales b cross join public.categories c`,
			`insert into public.customers (name, phone, is_priority) values ('María González', '8888-1111', true), ('Ana López', '8888-2222', false)`,
			`select public.register_sale_with_items(` + item("Blusas", 3, 120) + `, 'cash')`,
			`select public.register_sale_with_items(` + item("Pantalones", 2, 180) + `, 'transfer',
			   p_customer_id => (select id from public.customers where name = 'María González'),
			   p_fulfillment_method => 'delivery', p_delivery_cost => 60, p_delivery_charge => 80)`,
			`select public.register_sale_with_items(` + item("Vestidos", 1, 250) + `, 'cash',
			   p_customer_id => (select id from public.customers where name = 'Ana López'),
			   p_payment_status => 'partial', p_paid_amount => 100)`,
			`insert into public.expenses (concept, amount, payment_method) values ('Bolsas y etiquetas', 150, 'cash')`,
		}
		for _, sql := range steps {
			if _, err := tx.Exec(ctx, sql); err != nil {
				return fmt.Errorf("%w\n%s", err, sql)
			}
		}
		return nil
	})
}
