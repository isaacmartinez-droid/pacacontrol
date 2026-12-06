// Package config lee la configuración del proceso desde variables de entorno.
package config

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"time"
)

type Config struct {
	// Addr es la dirección HTTP donde escucha la API, por ejemplo ":8080".
	Addr string
	// DatabaseURL es la cadena de conexión a Postgres. El rol que conecta debe
	// ser miembro de "authenticated" y NO debe tener BYPASSRLS ni ser service_role:
	// cada petición se ejecuta con RLS del usuario, igual que en PostgREST.
	DatabaseURL string
	// SupabaseURL se usa para validar el emisor del JWT y descargar las llaves
	// públicas (JWKS). En la fase de transición los usuarios siguen entrando
	// con Supabase Auth y la API solo verifica sus tokens.
	SupabaseURL string
	// SupabaseJWTSecret es opcional: secreto HS256 heredado de proyectos que
	// todavía no usan llaves asimétricas.
	SupabaseJWTSecret string
	// CORSOrigins son los orígenes del navegador autorizados (la PWA y el admin).
	CORSOrigins     []string
	ShutdownTimeout time.Duration
}

func FromEnv() (Config, error) {
	cfg := Config{
		Addr:              envOr("API_ADDR", ":8080"),
		DatabaseURL:       os.Getenv("DATABASE_URL"),
		SupabaseURL:       strings.TrimRight(os.Getenv("SUPABASE_URL"), "/"),
		SupabaseJWTSecret: os.Getenv("SUPABASE_JWT_SECRET"),
		CORSOrigins:       splitList(os.Getenv("CORS_ORIGINS")),
		ShutdownTimeout:   15 * time.Second,
	}
	var errs []error
	if cfg.DatabaseURL == "" {
		errs = append(errs, errors.New("falta DATABASE_URL"))
	}
	if cfg.SupabaseURL == "" {
		errs = append(errs, errors.New("falta SUPABASE_URL"))
	} else if !strings.HasPrefix(cfg.SupabaseURL, "https://") && !strings.HasPrefix(cfg.SupabaseURL, "http://127.0.0.1") && !strings.HasPrefix(cfg.SupabaseURL, "http://localhost") {
		errs = append(errs, fmt.Errorf("SUPABASE_URL debe usar https: %q", cfg.SupabaseURL))
	}
	if cfg.SupabaseJWTSecret != "" && len(cfg.SupabaseJWTSecret) < 32 {
		errs = append(errs, errors.New("SUPABASE_JWT_SECRET debe tener al menos 32 caracteres"))
	}
	return cfg, errors.Join(errs...)
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func splitList(raw string) []string {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		if p := strings.TrimSpace(part); p != "" {
			out = append(out, strings.TrimRight(p, "/"))
		}
	}
	return out
}
