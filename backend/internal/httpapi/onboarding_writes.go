package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Escrituras del perfil del negocio y de la configuración inicial. Las
// funciones SQL repiten estas reglas; validar antes permite indicar `field`.

// onboardingName valida el nombre del negocio como las funciones SQL.
func onboardingName(value *string) (string, error) {
	var name string
	if value != nil {
		name = strings.TrimSpace(*value)
	}
	if n := utf8.RuneCountInString(name); n < 1 || n > 120 {
		return "", settingsError("invalid_business_name", "businessName", "")
	}
	return name, nil
}

// onboardingActivity devuelve la descripción limpia; vacía se guarda como
// null, igual que en la app.
func onboardingActivity(value *string) (*string, error) {
	if value == nil {
		return nil, nil
	}
	activity := strings.TrimSpace(*value)
	if utf8.RuneCountInString(activity) > 500 {
		return nil, settingsError("invalid_activity_description", "activityDescription", "")
	}
	if activity == "" {
		return nil, nil
	}
	return &activity, nil
}

// ---- PUT /v1/business-profile ----

type onboardingVocabularyInput struct {
	PurchaseSingular      *string `json:"purchaseSingular"`
	PurchasePlural        *string `json:"purchasePlural"`
	InventoryUnitSingular *string `json:"inventoryUnitSingular"`
	InventoryUnitPlural   *string `json:"inventoryUnitPlural"`
}

type onboardingProfileInput struct {
	BusinessName        *string                    `json:"businessName"`
	ActivityDescription *string                    `json:"activityDescription"`
	Vocabulary          *onboardingVocabularyInput `json:"vocabulary"`
}

// validate exige las cuatro palabras, de 1 a 40 caracteres, como
// validate_business_vocabulary. Se guardan sin espacios sobrantes.
func (v *onboardingVocabularyInput) validate() (vocabularyDTO, error) {
	if v == nil {
		return vocabularyDTO{}, settingsError("invalid_vocabulary", "vocabulary", "")
	}
	words := []struct {
		name  string
		value *string
	}{
		{"purchaseSingular", v.PurchaseSingular},
		{"purchasePlural", v.PurchasePlural},
		{"inventoryUnitSingular", v.InventoryUnitSingular},
		{"inventoryUnitPlural", v.InventoryUnitPlural},
	}
	clean := make([]string, len(words))
	for i, w := range words {
		if w.value != nil {
			clean[i] = strings.TrimSpace(*w.value)
		}
		if n := utf8.RuneCountInString(clean[i]); n < 1 || n > 40 {
			return vocabularyDTO{}, settingsError("invalid_vocabulary", "vocabulary."+w.name, "")
		}
	}
	return vocabularyDTO{
		PurchaseSingular: clean[0], PurchasePlural: clean[1],
		InventoryUnitSingular: clean[2], InventoryUnitPlural: clean[3],
	}, nil
}

func (s *Server) updateBusinessProfile(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in onboardingProfileInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		name, err := onboardingName(in.BusinessName)
		if err != nil {
			return writeResult{}, err
		}
		activity, err := onboardingActivity(in.ActivityDescription)
		if err != nil {
			return writeResult{}, err
		}
		vocabulary, err := in.Vocabulary.validate()
		if err != nil {
			return writeResult{}, err
		}
		vocabularyJSON, err := json.Marshal(vocabulary)
		if err != nil {
			return writeResult{}, err
		}
		// Si la configuración inicial no está completa, la función responde
		// onboarding_required.
		if _, err := tx.Exec(ctx, `select public.update_business_profile($1, $2, $3::jsonb)`,
			name, activity, string(vocabularyJSON)); err != nil {
			return writeResult{}, err
		}
		resp, err := loadSettingsResponse(ctx, tx)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: resp}, nil
	})
}

// ---- PUT /v1/onboarding/draft ----

type onboardingDraftInput struct {
	Step  *int64          `json:"step"`
	Draft json.RawMessage `json:"draft"`
}

func (s *Server) saveOnboardingDraft(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in onboardingDraftInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		if in.Step == nil || *in.Step < 0 || *in.Step > 7 {
			return writeResult{}, settingsError("invalid_onboarding_draft", "step", "El paso debe estar entre 0 y 7.")
		}
		var draft bytes.Buffer
		if err := json.Compact(&draft, in.Draft); err != nil || draft.Len() == 0 || draft.Bytes()[0] != '{' {
			return writeResult{}, settingsError("invalid_onboarding_draft", "draft", "El avance debe ser un objeto.")
		}
		// La base mide el texto de jsonb, que agrega espacios; si aun así
		// excede, la función responde invalid_onboarding_draft.
		if draft.Len() > 16000 {
			return writeResult{}, settingsError("invalid_onboarding_draft", "draft", "El avance admite hasta 16 000 bytes.")
		}
		// Si ya terminó, la función responde onboarding_completed.
		if _, err := tx.Exec(ctx, `select public.save_business_onboarding_draft($1::integer, $2::jsonb)`,
			*in.Step, draft.String()); err != nil {
			return writeResult{}, err
		}
		resp, err := loadSettingsResponse(ctx, tx)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: resp}, nil
	})
}

// ---- POST /v1/onboarding/complete ----

type onboardingCompleteInput struct {
	BusinessName        *string  `json:"businessName"`
	ActivityDescription *string  `json:"activityDescription"`
	TemplateKey         *string  `json:"templateKey"`
	InventoryMode       *string  `json:"inventoryMode"`
	TracksVariants      *bool    `json:"tracksVariants"`
	SalesMode           *string  `json:"salesMode"`
	FulfillmentMethods  []string `json:"fulfillmentMethods"`
	Categories          []string `json:"categories"`
}

type onboardingResult struct {
	Settings        settingsDTO         `json:"settings"`
	BusinessProfile *businessProfileDTO `json:"businessProfile"`
	Categories      []categoryDTO       `json:"categories"`
}

var (
	onboardingInventoryModes = []string{"units", "batches", "both"}
	onboardingSalesModes     = []string{"immediate", "credit", "both"}
	onboardingFulfillment    = []string{"pickup", "delivery"}
)

func (in onboardingCompleteInput) validateModes() error {
	if in.InventoryMode == nil || !slices.Contains(onboardingInventoryModes, *in.InventoryMode) {
		return settingsError("invalid_business_modes", "inventoryMode", "")
	}
	if in.TracksVariants == nil {
		return settingsError("invalid_business_modes", "tracksVariants", "")
	}
	if in.SalesMode == nil || !slices.Contains(onboardingSalesModes, *in.SalesMode) {
		return settingsError("invalid_business_modes", "salesMode", "")
	}
	if len(in.FulfillmentMethods) < 1 || len(in.FulfillmentMethods) > 2 {
		return settingsError("invalid_fulfillment_method", "fulfillmentMethods", "")
	}
	for i, m := range in.FulfillmentMethods {
		if !slices.Contains(onboardingFulfillment, m) || slices.Contains(in.FulfillmentMethods[:i], m) {
			return settingsError("invalid_fulfillment_method", "fulfillmentMethods["+strconv.Itoa(i)+"]", "")
		}
	}
	return nil
}

// onboardingCategories limpia los nombres como la app (sin espacios
// repetidos) y rechaza repeticiones en lugar de descartarlas.
func onboardingCategories(values []string) ([]string, error) {
	if len(values) < 1 || len(values) > 30 {
		return nil, settingsError("invalid_categories", "categories", "Confirma entre 1 y 30 categorías.")
	}
	out := make([]string, 0, len(values))
	seen := make([]string, 0, len(values))
	for i, v := range values {
		field := "categories[" + strconv.Itoa(i) + "]"
		name := categoryCleanName(v)
		if n := utf8.RuneCountInString(name); n < 1 || n > 80 {
			return nil, settingsError("invalid_categories", field, "Cada categoría debe tener entre 1 y 80 caracteres.")
		}
		key := strings.ToLower(name)
		if slices.Contains(seen, key) {
			return nil, settingsError("invalid_categories", field, "")
		}
		seen = append(seen, key)
		out = append(out, name)
	}
	return out, nil
}

func (s *Server) completeOnboarding(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in onboardingCompleteInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		name, err := onboardingName(in.BusinessName)
		if err != nil {
			return writeResult{}, err
		}
		activity, err := onboardingActivity(in.ActivityDescription)
		if err != nil {
			return writeResult{}, err
		}
		var templateKey string
		if in.TemplateKey != nil {
			templateKey = strings.TrimSpace(*in.TemplateKey)
		}
		var available bool
		if err := tx.QueryRow(ctx, `select exists (select 1 from public.business_templates
			where template_key = $1 and is_active)`, templateKey).Scan(&available); err != nil {
			return writeResult{}, err
		}
		if !available {
			return writeResult{}, settingsError("template_unavailable", "templateKey", "")
		}
		if err := in.validateModes(); err != nil {
			return writeResult{}, err
		}
		categories, err := onboardingCategories(in.Categories)
		if err != nil {
			return writeResult{}, err
		}
		// Si ya estaba completa, la función devuelve el perfil sin cambiarlo.
		if _, err := tx.Exec(ctx, `select public.complete_business_onboarding($1, $2, $3, $4, $5, $6, $7, $8)`,
			name, templateKey, *in.InventoryMode, *in.TracksVariants, *in.SalesMode,
			in.FulfillmentMethods, categories, activity); err != nil {
			return writeResult{}, err
		}
		resp, err := loadSettingsResponse(ctx, tx)
		if err != nil {
			return writeResult{}, err
		}
		res := onboardingResult{Settings: resp.Settings, BusinessProfile: resp.BusinessProfile}
		if res.Categories, err = categoryLoad(ctx, tx, `true`); err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusCreated, Body: res}, nil
	})
}
