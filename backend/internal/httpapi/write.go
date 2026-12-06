package httpapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/auth"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
)

const (
	maxWriteBody = 256 << 10
	// idempotencyTTL debe coincidir con la vigencia documentada (30 días).
	idempotencyTTL = "30 days"
)

// writeResult es lo que devuelve una escritura correcta.
type writeResult struct {
	Status int
	Body   any
}

// writeFunc ejecuta la escritura dentro de la transacción. body son los bytes
// originales; usa decodeBody para leerlos. Un *apiError se responde tal cual;
// un error de Postgres se traduce con el catálogo.
type writeFunc func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error)

type keyMode int

const (
	keyRequired keyMode = iota // POST
	keyOptional                // PUT y similares
)

// idempotentWrite aplica el diseño de backend/spec/escrituras.md: la clave y
// la escritura se confirman en la MISMA transacción y solo se guardan los
// éxitos. Un segundo intento simultáneo espera en el índice único hasta que
// el primero termina, y entonces repite su respuesta.
func (s *Server) idempotentWrite(w http.ResponseWriter, r *http.Request, mode keyMode, fn writeFunc) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWriteBody))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "body_too_large", "La información enviada es demasiado grande.")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_body", "No pudimos leer la información enviada.")
		return
	}
	key := r.Header.Get("Idempotency-Key")
	if key == "" && mode == keyRequired || key != "" && !validUUIDParam(key) {
		writeError(w, http.StatusBadRequest, "idempotency_key_required", "Falta la clave de la operación. Actualiza la app e intenta de nuevo.")
		return
	}
	h := sha256.New()
	h.Write([]byte(r.Method + "\n" + r.URL.Path + "?" + r.URL.RawQuery + "\n"))
	h.Write(body)
	base := h.Sum(nil)

	var (
		status   int
		payload  []byte
		replayed bool
	)
	// Un bloqueo mutuo o un fallo de serialización se reintenta una vez.
	for attempt := 0; attempt < 2; attempt++ {
		err = s.asTenant(r.Context(), db.ReadWrite, func(tx pgx.Tx, tenantID string) error {
			ctx := r.Context()
			// El negocio ya resuelto entra en la huella: la misma clave
			// enviada a dos negocios no debe confundirse, y enviar o no
			// X-Tenant-Id para el mismo negocio da la misma huella.
			hash := sha256.Sum256(append([]byte(tenantID+"\n"), base...))
			if _, err := tx.Exec(ctx, `set local lock_timeout = '5s'`); err != nil {
				return err
			}
			if key != "" {
				// Una clave propia vencida se puede volver a usar.
				if _, err := tx.Exec(ctx, `delete from public.api_idempotency_keys
					where owner_id = $1::uuid and key = $2::uuid and created_at < now() - $3::interval`,
					auth.UserID(ctx), key, idempotencyTTL); err != nil {
					return err
				}
				tag, err := tx.Exec(ctx, `insert into public.api_idempotency_keys (owner_id, key, request_hash)
					values ($1::uuid, $2::uuid, $3) on conflict do nothing`, auth.UserID(ctx), key, hash[:])
				if err != nil {
					return err
				}
				if tag.RowsAffected() == 0 {
					var storedHash []byte
					var storedStatus *int16
					if err := tx.QueryRow(ctx, `select request_hash, response_status, response_body
						from public.api_idempotency_keys where owner_id = $1::uuid and key = $2::uuid`,
						auth.UserID(ctx), key).Scan(&storedHash, &storedStatus, &payload); err != nil {
						return err
					}
					if !bytes.Equal(storedHash, hash[:]) {
						return newAPIError(http.StatusConflict, "idempotency_key_reused", "Esta operación ya se usó con otros datos. Vuelve a intentarlo desde el formulario.")
					}
					if storedStatus == nil {
						return &apiError{Status: http.StatusConflict, Code: "request_in_progress", Message: "La operación sigue en curso. Intenta de nuevo en unos segundos.", RetryAfter: 2}
					}
					status, replayed = int(*storedStatus), true
					return nil
				}
			}
			res, err := fn(ctx, tx, body)
			if err != nil {
				return err
			}
			if payload, err = json.Marshal(res.Body); err != nil {
				return err
			}
			status = res.Status
			if key != "" {
				if _, err := tx.Exec(ctx, `update public.api_idempotency_keys
					set response_status = $3, response_body = $4::jsonb
					where owner_id = $1::uuid and key = $2::uuid`, auth.UserID(ctx), key, status, string(payload)); err != nil {
					return err
				}
			}
			return nil
		})
		var pg *pgconn.PgError
		if err != nil && errors.As(err, &pg) && (pg.Code == "40P01" || pg.Code == "40001") && attempt == 0 {
			continue
		}
		break
	}
	if err != nil {
		var ae *apiError
		if errors.As(err, &ae) {
			writeAPIError(w, ae)
			return
		}
		if ae := translateDBError(err); ae != nil {
			if ae.Code == "business_rule" {
				s.log.Warn("regla SQL sin código", "path", r.URL.Path, "err", err)
			}
			writeAPIError(w, ae)
			return
		}
		s.handleDataError(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if replayed {
		w.Header().Set("Idempotency-Replayed", "true")
	}
	w.WriteHeader(status)
	_, _ = w.Write(payload)
	_, _ = w.Write([]byte("\n"))
}

// decodeBody lee un objeto JSON estricto: sin campos desconocidos ni datos de
// más. Los errores son 400 invalid_body.
func decodeBody(body []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	dec.UseNumber()
	if err := dec.Decode(v); err != nil {
		return newAPIError(http.StatusBadRequest, "invalid_body", "La información enviada no tiene el formato esperado.")
	}
	if dec.More() {
		return newAPIError(http.StatusBadRequest, "invalid_body", "La información enviada no tiene el formato esperado.")
	}
	return nil
}
