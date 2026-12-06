// Package migrationtest prueba migraciones sobre datos que ya existían, como
// ocurrirá en staging y producción.
package migrationtest

import (
	"context"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/testdb"
)

const (
	c1Migration = "20260923000000"
	ownerFull   = "c1c1c1c1-0000-4000-8000-000000000001" // con datos y nombre de negocio
	ownerBare   = "c1c1c1c1-0000-4000-8000-000000000002" // recién creada, sin onboarding
)

var businessTables = []string{
	"bale_other_expense_items", "bales", "business_history", "business_profiles",
	"business_settings", "cash_reconciliations", "categories", "customers",
	"daily_summaries", "damaged_products", "expenses", "monthly_expense_commitments",
	"sale_additional_payments", "sales",
}

func TestC1UpgradeKeepsExistingData(t *testing.T) {
	if testing.Short() {
		t.Skip("arranca un Postgres propio")
	}
	ctx := context.Background()
	inst, err := testdb.StartBefore(ctx, c1Migration)
	if err != nil {
		t.Fatal(err)
	}
	defer inst.Stop()
	pool, err := pgxpool.New(ctx, inst.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	database := &db.DB{Pool: pool}

	if err := seedBeforeC1(ctx, database); err != nil {
		t.Fatal(err)
	}
	before := snapshot(t, ctx, pool)

	if err := inst.ApplyFrom(ctx, c1Migration); err != nil {
		t.Fatalf("C1 sobre datos existentes: %v", err)
	}
	// Repetirla no debe fallar ni duplicar nada.
	if err := inst.ApplyFrom(ctx, c1Migration); err != nil {
		t.Fatalf("C1 repetida: %v", err)
	}

	if after := snapshot(t, ctx, pool); after != before {
		t.Fatalf("la migración cambió datos existentes:\nantes:   %s\ndespués: %s", before, after)
	}

	for _, table := range businessTables {
		var total, bad int
		if err := pool.QueryRow(ctx, `select count(*), count(*) filter (where tenant_id is distinct from owner_id) from public.`+table).Scan(&total, &bad); err != nil {
			t.Fatalf("%s: %v", table, err)
		}
		if bad != 0 {
			t.Errorf("%s: %d de %d filas sin tenant_id correcto", table, bad, total)
		}
	}

	rows, err := pool.Query(ctx, `
		select p.id::text, t.name, m.role, count(l.id)
		from public.profiles p
		left join public.tenants t on t.id = p.id
		left join public.memberships m on m.tenant_id = p.id and m.user_id = p.id
		left join public.locations l on l.tenant_id = p.id and l.is_default
		group by 1, 2, 3 order by 1`)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for rows.Next() {
		var id string
		var name, role *string
		var locations int
		if err := rows.Scan(&id, &name, &role, &locations); err != nil {
			t.Fatal(err)
		}
		got[id] = fmt.Sprintf("%v|%v|%d", deref(name), deref(role), locations)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		ownerFull: "Tienda Antigua|owner|1",
		ownerBare: "Cuenta Nueva|owner|1",
	}
	for id, w := range want {
		if got[id] != w {
			t.Errorf("%s: esperaba %s, obtuve %s", id, w, got[id])
		}
	}

	// Lo de siempre sigue funcionando después de C1: una venta nueva por la
	// función SQL recibe tenant_id.
	err = database.AsUser(ctx, ownerFull, db.ReadWrite, func(tx pgx.Tx) error {
		var inv, cat string
		if err := tx.QueryRow(ctx, `select bi.id::text, bi.category_id::text from public.bale_inventory bi
			join public.bales b on b.id = bi.bale_id where b.archived_at is null and bi.available_quantity > 0 limit 1`).Scan(&inv, &cat); err != nil {
			return err
		}
		var sale string
		if err := tx.QueryRow(ctx, `select id::text from public.register_sale_with_items($1::jsonb, 'cash', null, 'pickup', now(), null, 'paid', null, 0, 0)`,
			saleItems(cat, inv, 1, 50)).Scan(&sale); err != nil {
			return err
		}
		// Consulta aparte: en la misma sentencia no se vería la venta recién creada.
		var tenant string
		if err := tx.QueryRow(ctx, `select tenant_id::text from public.sales where id = $1::uuid`, sale).Scan(&tenant); err != nil {
			return err
		}
		if tenant != ownerFull {
			return fmt.Errorf("tenant_id = %s", tenant)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("venta después de C1: %v", err)
	}
}

func deref(s *string) string {
	if s == nil {
		return "<nil>"
	}
	return *s
}

// snapshot resume lo que la migración no debe tocar: cuántas filas hay y
// cuándo se actualizaron por última vez, tabla por tabla.
func snapshot(t *testing.T, ctx context.Context, pool *pgxpool.Pool) string {
	t.Helper()
	out := ""
	for _, table := range append([]string{"bale_inventory", "sale_items", "sale_item_allocations", "profiles"}, businessTables...) {
		var n int
		var marker *string
		q := `select count(*), null::text from public.` + table
		if hasColumn(t, ctx, pool, table, "updated_at") {
			q = `select count(*), md5(string_agg(id_text || '@' || updated_at::text, ',' order by id_text))
			     from (select coalesce(to_jsonb(x) ->> 'id', to_jsonb(x) ->> 'owner_id') id_text, updated_at from public.` + table + ` x) s`
		}
		if err := pool.QueryRow(ctx, q).Scan(&n, &marker); err != nil {
			t.Fatalf("%s: %v", table, err)
		}
		out += fmt.Sprintf("%s=%d/%s ", table, n, deref(marker))
	}
	var archived int
	if err := pool.QueryRow(ctx, `select count(*) from public.bales where archived_at is not null`).Scan(&archived); err != nil {
		t.Fatal(err)
	}
	return out + fmt.Sprintf("archivadas=%d", archived)
}

func hasColumn(t *testing.T, ctx context.Context, pool *pgxpool.Pool, table, column string) bool {
	t.Helper()
	var ok bool
	if err := pool.QueryRow(ctx, `select exists (select 1 from information_schema.columns
		where table_schema = 'public' and table_name = $1 and column_name = $2)`, table, column).Scan(&ok); err != nil {
		t.Fatal(err)
	}
	return ok
}

// seedBeforeC1 crea datos con el esquema anterior a C1 y por las mismas
// funciones que usa la app.
func seedBeforeC1(ctx context.Context, database *db.DB) error {
	pool := database.Pool
	if _, err := pool.Exec(ctx, `insert into auth.users (id, raw_user_meta_data) values
		($1, '{"display_name":"Dueña Antigua"}'), ($2, '{"display_name":"Cuenta Nueva"}')`, ownerFull, ownerBare); err != nil {
		return err
	}
	if _, err := pool.Exec(ctx, `update public.profiles set access_status = 'active' where id = $1`, ownerFull); err != nil {
		return err
	}
	return database.AsUser(ctx, ownerFull, db.ReadWrite, func(tx pgx.Tx) error {
		var firstErr error
		scalar := func(sql string, args ...any) string {
			var v string
			if firstErr == nil {
				if err := tx.QueryRow(ctx, sql, args...).Scan(&v); err != nil {
					firstErr = fmt.Errorf("%s: %w", sql, err)
				}
			}
			return v
		}
		exec := func(sql string, args ...any) {
			if firstErr == nil {
				if _, err := tx.Exec(ctx, sql, args...); err != nil {
					firstErr = fmt.Errorf("%s: %w", sql, err)
				}
			}
		}
		exec(`select public.complete_business_onboarding('Tienda Antigua', 'manual', 'batches', false, 'both',
			array['pickup','delivery'], array['Pantalones'], null)`)
		bale1 := scalar(`select id::text from public.create_bale_with_expense_details('2026-09-01', 1000, 50, 500,
			'[{"name":"Pantalones","quantity":10,"damagedPieces":1,"damageReason":"Manchas","priceLevel":"economic"}]',
			'[{"concept":"Bolsas","amount":25.5}]')`)
		bale2 := scalar(`select id::text from public.create_bale_with_expense_details('2026-09-05', 100, 0, 0,
			'[{"name":"Shorts","quantity":2,"damagedPieces":0,"priceLevel":"economic"}]', '[]')`)
		inv := scalar(`select id::text from public.bale_inventory where bale_id = $1::uuid`, bale1)
		cat := scalar(`select category_id::text from public.bale_inventory where id = $1::uuid`, inv)
		customer := scalar(`insert into public.customers (name) values ('Clienta Antigua') returning id::text`)
		sale := scalar(`select id::text from public.register_sale_with_items($1::jsonb, 'cash', $2::uuid, 'pickup',
			'2026-09-02T15:00:00Z', null, 'partial', 40, 0, 0)`, saleItems(cat, inv, 2, 100), customer)
		exec(`select public.complete_sale_payment($1::uuid, 'transfer')`, sale)
		exec(`insert into public.expenses (concept, amount, expense_date, category, bale_id, payment_method)
			values ('Flete', 40, '2026-09-02', 'transport', $1::uuid, 'cash')`, bale1)
		exec(`insert into public.monthly_expense_commitments (concept, category, monthly_amount) values ('Alquiler', 'rent', 500)`)
		exec(`select public.save_cash_reconciliation((now() at time zone 'America/Managua')::date,
			(now() at time zone 'America/Managua')::date, 100, 0, 0, 180, 'Cierre')`)
		// Archivada al final: sus triggers rechazan cualquier cambio posterior.
		exec(`select public.set_bale_archived($1::uuid, true, 'Liquidada')`, bale2)
		return firstErr
	})
}

// saleItems arma las líneas de register_sale_with_items.
func saleItems(category, inventory string, quantity, price int) string {
	return fmt.Sprintf(`[{"category_id":%q,"bale_inventory_id":%q,"price_lines":[{"quantity":%d,"unit_price":%d}]}]`,
		category, inventory, quantity, price)
}
