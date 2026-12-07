// Package auth verifica los JWT emitidos por Supabase Auth durante la
// transición. Acepta llaves asimétricas publicadas en JWKS y, si se configura,
// el secreto HS256 heredado.
package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/MicahParks/keyfunc/v3"
	"github.com/golang-jwt/jwt/v5"
)

type Verifier struct {
	issuer string
	secret []byte
	jwks   keyfunc.Keyfunc
	now    func() time.Time
}

type Options struct {
	SupabaseURL string
	// HS256Secret es opcional. Vacío desactiva por completo HS256.
	HS256Secret string
	// DisableJWKS evita descargar llaves (pruebas sin red).
	DisableJWKS bool
}

func NewVerifier(ctx context.Context, opts Options) (*Verifier, error) {
	v := &Verifier{issuer: strings.TrimRight(opts.SupabaseURL, "/") + "/auth/v1", now: time.Now}
	if opts.HS256Secret != "" {
		v.secret = []byte(opts.HS256Secret)
	}
	if !opts.DisableJWKS {
		k, err := keyfunc.NewDefaultCtx(ctx, []string{v.issuer + "/.well-known/jwks.json"})
		if err != nil {
			return nil, fmt.Errorf("no fue posible preparar las llaves JWKS: %w", err)
		}
		v.jwks = k
	}
	if v.secret == nil && v.jwks == nil {
		return nil, errors.New("no hay ningún método para verificar tokens")
	}
	return v, nil
}

var ErrUnauthorized = errors.New("token inválido o vencido")

// Verify devuelve el id del usuario (claim sub) si el token es válido.
func (v *Verifier) Verify(raw string) (string, error) {
	claims := jwt.RegisteredClaims{}
	token, err := jwt.ParseWithClaims(raw, &claims, v.key,
		jwt.WithValidMethods([]string{"ES256", "RS256", "EdDSA", "HS256"}),
		jwt.WithIssuer(v.issuer),
		jwt.WithAudience("authenticated"),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(30*time.Second),
		jwt.WithTimeFunc(v.now),
	)
	if err != nil || !token.Valid || claims.Subject == "" {
		return "", ErrUnauthorized
	}
	return claims.Subject, nil
}

func (v *Verifier) key(t *jwt.Token) (any, error) {
	if t.Method.Alg() == "HS256" {
		if v.secret == nil {
			return nil, errors.New("HS256 desactivado")
		}
		return v.secret, nil
	}
	if v.jwks == nil {
		return nil, errors.New("JWKS desactivado")
	}
	// golang-jwt rechaza la firma si el tipo de llave no coincide con el
	// algoritmo, lo que evita la confusión de algoritmos.
	return v.jwks.Keyfunc(t)
}

type ctxKey struct{}

// Middleware exige "Authorization: Bearer <token>" y guarda el usuario.
func (v *Verifier) Middleware(onError func(http.ResponseWriter, int, string, string)) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			header := r.Header.Get("Authorization")
			raw, ok := strings.CutPrefix(header, "Bearer ")
			if !ok || raw == "" {
				onError(w, http.StatusUnauthorized, "unauthorized", "Debes iniciar sesión.")
				return
			}
			userID, err := v.Verify(strings.TrimSpace(raw))
			if err != nil {
				onError(w, http.StatusUnauthorized, "unauthorized", "Tu sesión venció. Vuelve a iniciar sesión.")
				return
			}
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, userID)))
		})
	}
}

// UserID devuelve el usuario autenticado o "" si la ruta no pasó por Middleware.
func UserID(ctx context.Context) string {
	id, _ := ctx.Value(ctxKey{}).(string)
	return id
}
