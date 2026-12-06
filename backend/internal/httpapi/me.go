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
	// Memberships son los negocios a los que la persona tiene acceso (Fase C).
	// La app envía el elegido en X-Tenant-Id; con uno solo puede omitirla.
	Memberships []membershipDTO `json:"memberships"`
}

type membershipDTO struct {
	TenantID          string  `json:"tenantId"`
	Name              string  `json:"name"`
	Role              string  `json:"role"`
	Country           string  `json:"country"`
	Currency          string  `json:"currency"`
	Timezone          string  `json:"timezone"`
	Locale            string  `json:"locale"`
	DefaultLocationID *string `json:"defaultLocationId"`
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
	me.Memberships, err = loadMemberships(ctx, tx, userID)
	return me, err
}

// loadMemberships lista los negocios activos de la persona; el propio (el que
// nació con la cuenta) va primero.
func loadMemberships(ctx context.Context, tx pgx.Tx, userID string) ([]membershipDTO, error) {
	rows, err := tx.Query(ctx, `
		select t.id::text, t.name, m.role, t.country, t.currency, t.timezone, t.locale,
		       (select l.id::text from public.locations l
		        where l.tenant_id = t.id and l.is_default and l.archived_at is null)
		from public.memberships m
		join public.tenants t on t.id = m.tenant_id
		where m.user_id = $1::uuid and m.status = 'active' and t.status = 'active'
		order by t.id = $1::uuid desc, t.created_at, t.id`, userID)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (membershipDTO, error) {
		var m membershipDTO
		err := row.Scan(&m.TenantID, &m.Name, &m.Role, &m.Country, &m.Currency, &m.Timezone, &m.Locale, &m.DefaultLocationID)
		return m, err
	})
	if items == nil {
		items = []membershipDTO{}
	}
	return items, err
}
