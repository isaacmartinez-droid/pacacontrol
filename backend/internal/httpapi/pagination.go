package httpapi

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Paginación por cursor. El cursor es opaco para el cliente: base64url de un
// arreglo JSON [ruta, huella de filtros, claves de orden...]. Las claves son
// los valores de la última fila entregada, así que la página siguiente empieza
// justo después sin saltos ni duplicados aunque entren filas nuevas.

const (
	defaultPageLimit = 30
	maxPageLimit     = 100
	maxCursorLength  = 512
)

// cursorKey indica cómo validar cada clave antes de pasarla a Postgres: un
// valor mal formado debe dar 400 y no un error de conversión en la base.
type cursorKey int

const (
	cursorTime cursorKey = iota // timestamptz en RFC 3339
	cursorDate                  // date AAAA-MM-DD
	cursorUUID
	cursorText
)

// paramError es un parámetro inválido; su mensaje se muestra tal cual. code
// es el código estable del contrato: invalid_parameter o invalid_cursor.
type paramError struct{ code, message string }

func (e *paramError) Error() string { return e.message }

func badParam(message string) error { return &paramError{"invalid_parameter", message} }

// badCursor es un cursor mal formado, alterado o de otra ruta o filtros.
func badCursor() error {
	return &paramError{"invalid_cursor", "El cursor no es válido. Vuelve a cargar la lista desde el inicio."}
}

// writeParamError responde 400 con el código del error (invalid_cursor para
// cursores; invalid_parameter para todo lo demás).
func writeParamError(w http.ResponseWriter, err error) {
	code := "invalid_parameter"
	var pe *paramError
	if errors.As(err, &pe) {
		code = pe.code
	}
	writeError(w, http.StatusBadRequest, code, err.Error())
}

// pageRequest es el límite pedido y, si hay cursor, las claves de la última
// fila de la página anterior (nil en la primera página).
type pageRequest struct {
	Limit int
	After []string

	route   string
	filters string
}

// readPage valida limit y cursor. route y filters atan el cursor a la ruta y a
// los filtros con que se generó: con otros filtros sería un cursor inválido.
func readPage(r *http.Request, route, filters string, keys ...cursorKey) (pageRequest, error) {
	q := r.URL.Query()
	page := pageRequest{Limit: defaultPageLimit, route: route, filters: filterFingerprint(filters)}
	if raw, ok := q["limit"]; ok {
		n, err := strconv.Atoi(strings.TrimSpace(raw[0]))
		if err != nil || n < 1 || n > maxPageLimit {
			return page, badParam("El límite debe estar entre 1 y 100.")
		}
		page.Limit = n
	}
	raw := q.Get("cursor")
	if raw == "" {
		return page, nil
	}
	invalid := badCursor()
	if len(raw) > maxCursorLength {
		return page, invalid
	}
	decoded, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return page, invalid
	}
	var parts []string
	if err := json.Unmarshal(decoded, &parts); err != nil || len(parts) != 2+len(keys) {
		return page, invalid
	}
	if parts[0] != route || parts[1] != page.filters {
		return page, invalid
	}
	for i, kind := range keys {
		if !validCursorValue(kind, parts[2+i]) {
			return page, invalid
		}
	}
	page.After = parts[2:]
	return page, nil
}

func validCursorValue(kind cursorKey, v string) bool {
	switch kind {
	case cursorTime:
		_, err := time.Parse(time.RFC3339Nano, v)
		return err == nil
	case cursorDate:
		_, err := time.Parse(time.DateOnly, v)
		return err == nil
	case cursorUUID:
		return isUUID(v)
	default:
		return true
	}
}

// filterFingerprint resume los filtros para que el cursor no crezca con ellos
// (q puede medir 120 caracteres).
func filterFingerprint(filters string) string {
	sum := sha256.Sum256([]byte(filters))
	return hex.EncodeToString(sum[:6])
}

// next devuelve nextCursor a partir de la última fila entregada, o nil si no
// hay más filas. hasMore viene de pedir Limit+1 filas.
func (p pageRequest) next(hasMore bool, keys ...string) *string {
	if !hasMore {
		return nil
	}
	parts := append([]string{p.route, p.filters}, keys...)
	b, _ := json.Marshal(parts)
	s := base64.RawURLEncoding.EncodeToString(b)
	return &s
}

// trimPage recorta la fila extra y avisa si había más.
func trimPage[T any](items []T, limit int) ([]T, bool) {
	if len(items) > limit {
		return items[:limit], true
	}
	return items, false
}

// cursorTimeKey serializa un instante sin perder los microsegundos de Postgres.
func cursorTimeKey(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

// sqlArgs acumula argumentos posicionales para armar filtros dinámicos.
type sqlArgs []any

func (a *sqlArgs) add(v any) string {
	*a = append(*a, v)
	return "$" + strconv.Itoa(len(*a))
}

// ---- parámetros comunes ----

func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
				return false
			}
		}
	}
	return true
}

// pathID lee y valida el {id} de la ruta.
func pathID(r *http.Request) (string, error) {
	id := r.PathValue("id")
	if !isUUID(id) {
		return "", badParam("El identificador no es válido.")
	}
	return strings.ToLower(id), nil
}

// queryUUID lee un filtro opcional con formato UUID.
func queryUUID(r *http.Request, name string) (string, error) {
	v := r.URL.Query().Get(name)
	if v == "" {
		return "", nil
	}
	if !isUUID(v) {
		return "", badParam(name + " no es un identificador válido.")
	}
	return strings.ToLower(v), nil
}

// queryBool lee un filtro booleano opcional; nil significa "sin filtro".
func queryBool(r *http.Request, name string) (*bool, error) {
	v := r.URL.Query().Get(name)
	switch v {
	case "":
		return nil, nil
	case "true":
		b := true
		return &b, nil
	case "false":
		b := false
		return &b, nil
	}
	return nil, badParam(name + " debe ser true o false.")
}

func boolFilterKey(b *bool) string {
	if b == nil {
		return ""
	}
	return strconv.FormatBool(*b)
}

// utcTime normaliza los instantes de respuesta a UTC (RFC 3339).
func utcTime(t *time.Time) *time.Time {
	if t == nil {
		return nil
	}
	u := t.UTC()
	return &u
}
