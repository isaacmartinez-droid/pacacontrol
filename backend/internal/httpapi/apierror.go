package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/isaacmartinez-droid/pacacontrol/backend/spec"
)

// apiError es un error con forma de respuesta: lo puede devolver un handler o
// salir de traducir un error de Postgres.
type apiError struct {
	Status  int
	Code    string
	Message string
	Field   string
	Details map[string]any
	// RetryAfter, en segundos, para 409 request_in_progress.
	RetryAfter int
}

func (e *apiError) Error() string { return e.Code + ": " + e.Message }

func newAPIError(status int, code, message string) *apiError {
	return &apiError{Status: status, Code: code, Message: message}
}

func writeAPIError(w http.ResponseWriter, e *apiError) {
	if e.RetryAfter > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(e.RetryAfter))
	}
	body := map[string]any{"code": e.Code, "message": e.Message}
	if e.Field != "" {
		body["field"] = e.Field
	}
	if len(e.Details) > 0 {
		body["details"] = e.Details
	}
	writeJSON(w, e.Status, map[string]any{"error": body})
}

// ---- catálogo de errores de la base (spec/errores-sql.json) ----

type catalogEntry struct {
	pattern *regexp.Regexp
	code    string
	status  int
}

type codeInfo struct {
	Status                 int     `json:"status"`
	Message                string  `json:"message"`
	DetailsFromPlaceholder *string `json:"detailsFromPlaceholder"`
}

type errorCatalog struct {
	entries []catalogEntry
	codes   map[string]codeInfo
}

var (
	catalogOnce sync.Once
	catalog     *errorCatalog
	catalogErr  error
)

func loadErrorCatalog() (*errorCatalog, error) {
	catalogOnce.Do(func() {
		var raw struct {
			Errors []struct {
				Message string `json:"message"`
				Code    string `json:"code"`
				Status  int    `json:"status"`
			} `json:"errors"`
			Codes map[string]codeInfo `json:"codes"`
		}
		if catalogErr = json.Unmarshal(spec.ErroresSQL, &raw); catalogErr != nil {
			return
		}
		c := &errorCatalog{codes: raw.Codes}
		for _, e := range raw.Errors {
			// "{}" marca un valor variable dentro del mensaje SQL.
			quoted := regexp.QuoteMeta(e.Message)
			pattern := "^" + strings.ReplaceAll(quoted, `\{\}`, `(.+?)`) + "$"
			re, err := regexp.Compile(pattern)
			if err != nil {
				catalogErr = err
				return
			}
			c.entries = append(c.entries, catalogEntry{pattern: re, code: e.Code, status: e.Status})
		}
		catalog = c
	})
	return catalog, catalogErr
}

// genericMessages se usa mientras un código no tenga texto propio.
var genericMessages = map[int]string{
	http.StatusUnauthorized:        "Tu sesión venció. Vuelve a iniciar sesión.",
	http.StatusForbidden:           "No tienes permiso para hacer esto.",
	http.StatusNotFound:            "No encontramos ese registro.",
	http.StatusConflict:            "No se puede hacer este cambio con el estado actual. Actualiza e intenta de nuevo.",
	http.StatusUnprocessableEntity: "Revisa los datos e intenta de nuevo.",
}

func (c *errorCatalog) message(code string, status int) string {
	if info, ok := c.codes[code]; ok && info.Message != "" {
		return info.Message
	}
	if m, ok := genericMessages[status]; ok {
		return m
	}
	return "Ocurrió un error. Intenta de nuevo."
}

// constraintCodes traduce violaciones de check (23514) por prefijo de nombre.
var constraintCodes = []struct{ prefix, code string }{
	{"bale_inventory_check", "insufficient_stock"},
	{"bales_archived_reason_check", "invalid_archive_state"},
	{"sales_notes_check", "invalid_notes"},
	{"bales_notes_check", "invalid_notes"},
	{"cash_reconciliations_notes_check", "invalid_notes"},
	{"customers_", "invalid_customer"},
	{"expenses_", "invalid_expense"},
	{"monthly_expense_commitments_", "invalid_monthly_expense"},
	{"damaged_products_", "invalid_damage"},
	{"business_settings_", "invalid_settings"},
}

// translateDBError convierte un error de Postgres en una respuesta estable.
// Devuelve nil si no es un error de la base conocido (será un 500).
func translateDBError(err error) *apiError {
	var pg *pgconn.PgError
	if !errors.As(err, &pg) {
		return nil
	}
	c, cerr := loadErrorCatalog()
	if cerr != nil {
		return nil
	}
	switch pg.Code {
	case "55P03", "40P01", "40001":
		return &apiError{Status: http.StatusConflict, Code: "request_in_progress",
			Message: "Hay otro cambio en curso. Intenta de nuevo en unos segundos.", RetryAfter: 2}
	case "22003":
		return &apiError{Status: http.StatusUnprocessableEntity, Code: "invalid_amount", Message: c.message("invalid_amount", 422)}
	}
	for _, e := range c.entries {
		m := e.pattern.FindStringSubmatch(pg.Message)
		if m == nil {
			continue
		}
		out := &apiError{Status: e.status, Code: e.code, Message: c.message(e.code, e.status)}
		if info, ok := c.codes[e.code]; ok && info.DetailsFromPlaceholder != nil && len(m) > 1 {
			out.Details = map[string]any{*info.DetailsFromPlaceholder: detailValue(m[1])}
		}
		return out
	}
	if pg.Code == "23514" {
		code := "business_rule"
		for _, cc := range constraintCodes {
			if strings.HasPrefix(pg.ConstraintName, cc.prefix) {
				code = cc.code
				break
			}
		}
		status := http.StatusUnprocessableEntity
		if code == "insufficient_stock" {
			status = http.StatusConflict
		}
		return &apiError{Status: status, Code: code, Message: c.message(code, status)}
	}
	if pg.Code == "42501" {
		return &apiError{Status: http.StatusForbidden, Code: "forbidden", Message: c.message("forbidden", 403)}
	}
	if pg.Code == "P0001" {
		// Regla SQL sin código asignado: la prueba de catálogo debería evitarlo.
		return &apiError{Status: http.StatusUnprocessableEntity, Code: "business_rule", Message: c.message("business_rule", 422)}
	}
	return nil
}

func detailValue(s string) any {
	if n, err := strconv.ParseFloat(s, 64); err == nil {
		return n
	}
	return s
}
