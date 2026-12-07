package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/auth"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
)

type legalAcceptanceInput struct {
	TermsVersion   *string `json:"termsVersion"`
	PrivacyVersion *string `json:"privacyVersion"`
}

// acceptLegalTerms registra la aceptación de términos y privacidad. No usa
// asActiveUser ni idempotentWrite: las cuentas nuevas nacen suspendidas hasta
// que el administrador las aprueba y aun así deben poder aceptar. Repetirla es
// inofensivo (solo actualiza la fecha), así que no necesita clave.
func (s *Server) acceptLegalTerms(w http.ResponseWriter, r *http.Request) {
	body, aerr := readSmallBody(w, r)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	var in legalAcceptanceInput
	if err := decodeBody(body, &in); err != nil {
		writeAPIError(w, err.(*apiError))
		return
	}
	terms, privacy := trimPtr(in.TermsVersion), trimPtr(in.PrivacyVersion)
	for field, v := range map[string]string{"termsVersion": terms, "privacyVersion": privacy} {
		if n := utf8.RuneCountInString(v); n < 1 || n > 40 {
			writeAPIError(w, &apiError{Status: http.StatusUnprocessableEntity, Code: "invalid_legal_version",
				Message: "La versión de los documentos legales no es válida. Actualiza la app.", Field: field})
			return
		}
	}
	userID := auth.UserID(r.Context())
	var me meResponse
	err := s.db.AsUser(r.Context(), userID, db.ReadWrite, func(tx pgx.Tx) error {
		if _, err := tx.Exec(r.Context(), `select public.accept_legal_terms($1, $2)`, terms, privacy); err != nil {
			return err
		}
		var err error
		me, err = loadMe(r.Context(), tx, userID)
		return err
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "profile_not_found", "No encontramos el perfil de esta cuenta.")
			return
		}
		if ae := translateDBError(err); ae != nil {
			writeAPIError(w, ae)
			return
		}
		s.internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, me)
}

type businessTemplate struct {
	Key                 string          `json:"key"`
	Version             int             `json:"version"`
	Name                string          `json:"name"`
	Description         string          `json:"description"`
	SuggestedCategories []string        `json:"suggestedCategories"`
	Vocabulary          json.RawMessage `json:"vocabulary"`
}

// listBusinessTemplates devuelve las plantillas activas para el asistente
// inicial y Ajustes, con la forma de mapBusinessTemplate.
func (s *Server) listBusinessTemplates(w http.ResponseWriter, r *http.Request) {
	items := []businessTemplate{}
	err := s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		rows, err := tx.Query(r.Context(), `
			select template_key, version, name, description,
			  coalesce(config -> 'suggested_categories', '[]'::jsonb), coalesce(config -> 'vocabulary', '{}'::jsonb)
			from public.business_templates
			where is_active
			order by name, version desc`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var t businessTemplate
			var suggested json.RawMessage
			if err := rows.Scan(&t.Key, &t.Version, &t.Name, &t.Description, &suggested, &t.Vocabulary); err != nil {
				return err
			}
			// Igual que el JS: si no es una lista, queda vacía.
			if json.Unmarshal(suggested, &t.SuggestedCategories) != nil || t.SuggestedCategories == nil {
				t.SuggestedCategories = []string{}
			}
			items = append(items, t)
		}
		return rows.Err()
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

// readSmallBody lee un cuerpo de hasta 4 kB.
func readSmallBody(w http.ResponseWriter, r *http.Request) ([]byte, *apiError) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<10))
	if err != nil {
		return nil, newAPIError(http.StatusBadRequest, "invalid_body", "No pudimos leer la información enviada.")
	}
	return body, nil
}

func trimPtr(s *string) string {
	if s == nil {
		return ""
	}
	return strings.TrimSpace(*s)
}
