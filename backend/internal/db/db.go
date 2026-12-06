// Package db abre el pool de Postgres y ejecuta cada petición con la identidad
// del usuario, para que las políticas RLS y las funciones existentes sigan
// aplicando exactamente igual que con PostgREST.
package db

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type DB struct {
	Pool *pgxpool.Pool
}

func Open(ctx context.Context, url string) (*DB, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("DATABASE_URL inválida: %w", err)
	}
	cfg.MaxConns = 20
	cfg.MaxConnIdleTime = 5 * time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := pool.Ping(pingCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("no fue posible conectar a Postgres: %w", err)
	}
	return &DB{Pool: pool}, nil
}

func (d *DB) Close() { d.Pool.Close() }

// Mode indica si la transacción puede escribir.
type Mode int

const (
	ReadOnly Mode = iota
	// Snapshot es de solo lectura con REPEATABLE READ: todas las consultas
	// ven la misma foto de la base. Úsalo cuando una respuesta combina varias
	// consultas (dashboard, alertas, vista previa del arqueo).
	Snapshot
	ReadWrite
)

// AsUser ejecuta fn en una transacción con rol "authenticated" y el sub del
// usuario, el mismo contexto que crea PostgREST. Ningún handler debe consultar
// datos de negocio fuera de AsUser.
func (d *DB) AsUser(ctx context.Context, userID string, mode Mode, fn func(pgx.Tx) error) error {
	if userID == "" {
		return errors.New("AsUser requiere un usuario")
	}
	opts := pgx.TxOptions{AccessMode: pgx.ReadWrite}
	switch mode {
	case ReadOnly:
		opts.AccessMode = pgx.ReadOnly
	case Snapshot:
		opts.AccessMode = pgx.ReadOnly
		opts.IsoLevel = pgx.RepeatableRead
	}
	tx, err := d.Pool.BeginTx(ctx, opts)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // no-op tras Commit

	claims, _ := json.Marshal(map[string]string{"sub": userID, "role": "authenticated"})
	// set_config(..., true) equivale a SET LOCAL: se revierte al terminar la
	// transacción, así que una conexión del pool nunca conserva la identidad.
	if _, err := tx.Exec(ctx, `select
		set_config('role', 'authenticated', true),
		set_config('request.jwt.claim.sub', $1, true),
		set_config('request.jwt.claims', $2, true)`, userID, string(claims)); err != nil {
		return fmt.Errorf("no fue posible fijar la identidad: %w", err)
	}
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
