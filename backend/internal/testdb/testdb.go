// Package testdb arranca un Postgres temporal (embedded-postgres) con el
// esquema real de supabase/migrations. Nunca se conecta a Supabase.
package testdb

import (
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
	"github.com/jackc/pgx/v5"
)

// authShim reproduce lo mínimo de Supabase que usan las migraciones: los roles,
// la tabla auth.users y auth.uid(). Es la misma simulación que las pruebas
// de Node (tests/*.postgres.test.js).
const authShim = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid;
$$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
`

type Instance struct {
	URL  string
	stop func() error
}

func (i *Instance) Stop() error { return i.stop() }

// Start arranca Postgres en un puerto libre y aplica todas las migraciones.
func Start(ctx context.Context) (*Instance, error) { return StartBefore(ctx, "") }

// StartBefore aplica solo las migraciones anteriores a before (por nombre de
// archivo; "" aplica todas). Sirve para probar una migración sobre datos que
// ya existían, con ApplyFrom.
func StartBefore(ctx context.Context, before string) (*Instance, error) {
	port, err := freePort()
	if err != nil {
		return nil, err
	}
	runtimeDir, err := os.MkdirTemp("", "pacacontrol-pg-")
	if err != nil {
		return nil, err
	}
	pg := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(embeddedpostgres.V16).
		// UTF8 como Supabase. Sin esto, en Windows la base nace en SQL_ASCII y
		// funciones como translate() o length() operan byte a byte.
		Encoding("UTF8").
		Locale("C").
		Port(uint32(port)).
		RuntimePath(runtimeDir).
		Logger(io.Discard))
	if err := pg.Start(); err != nil {
		os.RemoveAll(runtimeDir)
		return nil, fmt.Errorf("no arrancó el Postgres embebido: %w", err)
	}
	inst := &Instance{
		URL: fmt.Sprintf("postgres://postgres:postgres@127.0.0.1:%d/postgres?sslmode=disable", port),
		stop: func() error {
			err := pg.Stop()
			os.RemoveAll(runtimeDir)
			return err
		},
	}
	if err := applySchema(ctx, inst.URL, before); err != nil {
		inst.Stop()
		return nil, err
	}
	return inst, nil
}

func applySchema(ctx context.Context, url, before string) error {
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return err
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, authShim); err != nil {
		return fmt.Errorf("shim de auth: %w", err)
	}
	return applyMigrations(ctx, conn, func(name string) bool { return before == "" || name < before })
}

// ApplyFrom aplica las migraciones desde from (incluida) en adelante.
func (i *Instance) ApplyFrom(ctx context.Context, from string) error {
	conn, err := pgx.Connect(ctx, i.URL)
	if err != nil {
		return err
	}
	defer conn.Close(ctx)
	return applyMigrations(ctx, conn, func(name string) bool { return name >= from })
}

func applyMigrations(ctx context.Context, conn *pgx.Conn, include func(string) bool) error {
	dir := MigrationsDir()
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var files []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".sql") && include(e.Name()) {
			files = append(files, e.Name())
		}
	}
	sort.Strings(files)
	for _, name := range files {
		sql, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return err
		}
		// Sin argumentos pgx usa el protocolo simple: admite varias sentencias.
		if _, err := conn.Exec(ctx, string(sql)); err != nil {
			return fmt.Errorf("migración %s: %w", name, err)
		}
	}
	return nil
}

// MigrationsDir devuelve la ruta absoluta de supabase/migrations.
func MigrationsDir() string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(file), "..", "..", "..", "supabase", "migrations")
}

func freePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}
