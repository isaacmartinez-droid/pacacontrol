package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/auth"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
)

type meResponse struct {
	ID                string          `json:"id"`
	DisplayName       *string         `json:"displayName"`
	AccessStatus      string          `json:"accessStatus"`
	ServicePlan       string          `json:"servicePlan"`
	AccountRole       string          `json:"accountRole"`
	LegalTermsVersion *string         `json:"legalTermsVersion"`
	TermsAcceptedAt   *time.Time      `json:"termsAcceptedAt"`
	PrivacyVersion    *string         `json:"privacyVersion"`
	PrivacyAcceptedAt *time.Time      `json:"privacyAcceptedAt"`
	Business          *businessHeader `json:"business"`
}

type businessHeader struct {
	Name             *string         `json:"name"`
	TemplateKey      *string         `json:"templateKey"`
	OnboardingStatus string          `json:"onboardingStatus"`
	Vocabulary       json.RawMessage `json:"vocabulary"`
}

func (s *Server) getMe(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserID(r.Context())
	var me meResponse
	err := s.db.AsUser(r.Context(), userID, db.ReadOnly, func(tx pgx.Tx) error {
		var err error
		me, err = loadMe(r.Context(), tx, userID)
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "profile_not_found", "No encontramos el perfil de esta cuenta.")
		return
	}
	if err != nil {
		s.internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, me)
}

// loadMe lee el perfil de la cuenta. No exige cuenta activa: el perfil es lo
// que la app necesita para mostrar por qué no hay acceso.
func loadMe(ctx context.Context, tx pgx.Tx, userID string) (meResponse, error) {
	var me meResponse
	var biz businessHeader
	var hasBusiness bool
	// RLS limita profiles a la fila propia; el filtro por id es explícito
	// para no depender solo de la política.
	err := tx.QueryRow(ctx, `
		select p.id::text, p.display_name, p.access_status, p.service_plan, p.account_role,
		       p.legal_terms_version, p.terms_accepted_at, p.privacy_version, p.privacy_accepted_at,
		       bp.owner_id is not null, bp.business_name, bp.template_key,
		       coalesce(bp.onboarding_status, 'pending'), coalesce(bp.vocabulary, '{}'::jsonb)
		from public.profiles p
		left join public.business_profiles bp on bp.owner_id = p.id
		where p.id = $1::uuid`, userID).Scan(
		&me.ID, &me.DisplayName, &me.AccessStatus, &me.ServicePlan, &me.AccountRole,
		&me.LegalTermsVersion, &me.TermsAcceptedAt, &me.PrivacyVersion, &me.PrivacyAcceptedAt,
		&hasBusiness, &biz.Name, &biz.TemplateKey, &biz.OnboardingStatus, &biz.Vocabulary)
	if err != nil {
		return me, err
	}
	if hasBusiness {
		me.Business = &biz
	}
	return me, nil
}
