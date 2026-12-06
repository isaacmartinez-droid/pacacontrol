// Comando applymigration aplica UNA migración SQL a una base remota, con
// protecciones para no equivocarse de proyecto.
//
//	go run ./cmd/applymigration -env .env.staging.local -project <ref> -file ../supabase/migrations/<archivo>.sql
//
//   - Lee DATABASE_URL del archivo -env (nunca de la línea de comandos, para que
//     la contraseña no quede en el historial).
//   - Se niega si el host no contiene el identificador -project.
//   - Por defecto solo muestra lo que haría; aplica únicamente con -apply.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func main() {
	envFile := flag.String("env", "", "archivo con DATABASE_URL=...")
	project := flag.String("project", "", "identificador del proyecto Supabase esperado en el host")
	file := flag.String("file", "", "migración .sql a aplicar")
	apply := flag.Bool("apply", false, "aplicar de verdad (sin esto, solo verifica)")
	flag.Parse()
	if err := run(*envFile, *project, *file, *apply); err != nil {
		fmt.Fprintln(os.Stderr, "ERROR:", err)
		os.Exit(1)
	}
}

func run(envFile, project, file string, apply bool) error {
	if envFile == "" || project == "" || file == "" {
		return errors.New("faltan -env, -project o -file")
	}
	dbURL, err := readEnv(envFile, "DATABASE_URL")
	if err != nil {
		return err
	}
	u, err := url.Parse(dbURL)
	if err != nil {
		return fmt.Errorf("DATABASE_URL inválida: %w", err)
	}
	// El pooler de Supabase lleva el ref en el usuario (postgres.<ref>); la
	// conexión directa, en el host (db.<ref>.supabase.co).
	if !strings.Contains(u.Host, project) && !strings.Contains(u.User.Username(), project) {
		return fmt.Errorf("la conexión (%s) no es del proyecto %s; no se aplica nada", u.Host, project)
	}
	sql, err := os.ReadFile(file)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, dbURL)
	if err != nil {
		return fmt.Errorf("no fue posible conectar: %w", err)
	}
	defer conn.Close(ctx)

	var dbName, version string
	var hasProfiles bool
	if err := conn.QueryRow(ctx, `select current_database(), version(), to_regclass('public.profiles') is not null`).Scan(&dbName, &version, &hasProfiles); err != nil {
		return err
	}
	fmt.Printf("Destino: %s / base %s\n%s\n", u.Host, dbName, strings.SplitN(version, ",", 2)[0])
	if !hasProfiles {
		return errors.New("la base no tiene public.profiles: no parece la base de la app; no se aplica nada")
	}
	var exists bool
	if err := conn.QueryRow(ctx, `select to_regclass('public.api_idempotency_keys') is not null`).Scan(&exists); err != nil {
		return err
	}
	fmt.Printf("api_idempotency_keys existe antes: %v\n", exists)
	if !apply {
		fmt.Println("Solo verificación. Repite con -apply para aplicar.")
		return nil
	}
	// La migración trae su propio begin/commit: si algo falla, no queda nada.
	if _, err := conn.Exec(ctx, string(sql)); err != nil {
		return fmt.Errorf("la migración falló y se revirtió: %w", err)
	}
	var rls bool
	if err := conn.QueryRow(ctx, `select relrowsecurity from pg_class where oid = 'public.api_idempotency_keys'::regclass`).Scan(&rls); err != nil {
		return err
	}
	fmt.Printf("Aplicada. api_idempotency_keys existe con RLS=%v\n", rls)
	return nil
}

func readEnv(path, key string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if v, ok := strings.CutPrefix(line, key+"="); ok {
			return strings.Trim(v, `"'`), nil
		}
	}
	return "", fmt.Errorf("%s no está en %s", key, path)
}
