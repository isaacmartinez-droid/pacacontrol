package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// Las preferencias se normalizan igual que normalizeBusinessSettings
// (src/utils/businessSettings.js) y mapBusinessProfile
// (src/utils/businessProfile.js): un valor guardado fuera de rango vuelve al
// predeterminado en lugar de llegar tal cual a la app.

// pricingRules es el esquema PricingRules. Son factores y porcentajes, no
// dinero, así que se usan números (como en el contrato).
type pricingRules struct {
	EconomicFactor             float64 `json:"economicFactor"`
	StandardFactor             float64 `json:"standardFactor"`
	PremiumFactor              float64 `json:"premiumFactor"`
	SpecialFactor              float64 `json:"specialFactor"`
	RoundingStep               int     `json:"roundingStep"`
	MinimumPrice               float64 `json:"minimumPrice"`
	MaximumPrice               float64 `json:"maximumPrice"`
	EstimatedDamagePercent     float64 `json:"estimatedDamagePercent"`
	LiquidationDiscountPercent float64 `json:"liquidationDiscountPercent"`
	WholesaleDiscountPercent   float64 `json:"wholesaleDiscountPercent"`
	WholesaleMinQuantity       int     `json:"wholesaleMinQuantity"`
}

var defaultPricingRules = pricingRules{
	EconomicFactor: 1, StandardFactor: 1.2, PremiumFactor: 1.5, SpecialFactor: 2,
	RoundingStep: 5, MinimumPrice: 0, MaximumPrice: 0, EstimatedDamagePercent: 0,
	LiquidationDiscountPercent: 20, WholesaleDiscountPercent: 15, WholesaleMinQuantity: 6,
}

type pricingRuleTemplate struct {
	ID    string       `json:"id"`
	Name  string       `json:"name"`
	Rules pricingRules `json:"rules"`
}

type settingsDTO struct {
	DashboardKpis             []string              `json:"dashboardKpis"`
	DashboardPeriod           string                `json:"dashboardPeriod"`
	DefaultPaymentMethod      string                `json:"defaultPaymentMethod"`
	DefaultPaymentStatus      string                `json:"defaultPaymentStatus"`
	DefaultTargetProfitAmount finance.Money         `json:"defaultTargetProfitAmount"`
	DefaultDeliveryCost       finance.Money         `json:"defaultDeliveryCost"`
	DefaultDeliveryCharge     finance.Money         `json:"defaultDeliveryCharge"`
	WarnBelowRecommended      bool                  `json:"warnBelowRecommended"`
	DefaultPricingRules       pricingRules          `json:"defaultPricingRules"`
	PricingRuleTemplates      []pricingRuleTemplate `json:"pricingRuleTemplates"`
}

type vocabularyDTO struct {
	PurchaseSingular      string `json:"purchaseSingular"`
	PurchasePlural        string `json:"purchasePlural"`
	InventoryUnitSingular string `json:"inventoryUnitSingular"`
	InventoryUnitPlural   string `json:"inventoryUnitPlural"`
}

type businessProfileDTO struct {
	OwnerID             string          `json:"ownerId"`
	BusinessName        string          `json:"businessName"`
	ActivityDescription string          `json:"activityDescription"`
	TemplateKey         string          `json:"templateKey"`
	TemplateVersion     *int64          `json:"templateVersion"`
	InventoryMode       string          `json:"inventoryMode"`
	TracksVariants      bool            `json:"tracksVariants"`
	SalesMode           string          `json:"salesMode"`
	FulfillmentMethods  []string        `json:"fulfillmentMethods"`
	Vocabulary          vocabularyDTO   `json:"vocabulary"`
	OnboardingStatus    string          `json:"onboardingStatus"`
	OnboardingStep      int64           `json:"onboardingStep"`
	OnboardingDraft     json.RawMessage `json:"onboardingDraft"`
	CompletedAt         *time.Time      `json:"completedAt"`
}

type settingsResponse struct {
	Settings        settingsDTO         `json:"settings"`
	BusinessProfile *businessProfileDTO `json:"businessProfile"`
}

var (
	dashboardKpiIDs = []string{"netResult", "collected", "receivables", "baleInvestment", "baleInvestmentRemaining",
		"baleCollected", "inventoryValue", "operatingExpenses", "monthlyExpenseReserve", "ordersTotal",
		"cashCollected", "transferCollected", "pendingDeliveries", "availablePieces", "damagedPieces"}
	defaultDashboardKpis = []string{"netResult", "collected", "baleInvestment", "availablePieces"}
	settingsPaymentTypes = []string{"cash", "transfer", "card", "other"}
)

// maxSafeInteger es Number.MAX_SAFE_INTEGER, el tope de numberInRange en JS.
var maxSafeInteger = finance.MoneyFromInt(9007199254740991)

func defaultSettings() settingsDTO {
	return settingsDTO{
		DashboardKpis: slices.Clone(defaultDashboardKpis), DashboardPeriod: "month",
		DefaultPaymentMethod: "cash", DefaultPaymentStatus: "paid", WarnBelowRecommended: true,
		DefaultPricingRules: defaultPricingRules, PricingRuleTemplates: []pricingRuleTemplate{},
	}
}

// ---- normalización (equivalente a las funciones JS) ----

// jsNumber imita Number(value): ausente es NaN, null es 0.
func jsNumber(m map[string]any, key string) float64 {
	v, ok := m[key]
	if !ok {
		return math.NaN()
	}
	switch x := v.(type) {
	case nil:
		return 0
	case bool:
		if x {
			return 1
		}
		return 0
	case float64:
		return x
	case string:
		s := strings.TrimSpace(x)
		if s == "" {
			return 0
		}
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return math.NaN()
		}
		return f
	}
	return math.NaN()
}

func inRange(v, fallback, lo, hi float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < lo || v > hi {
		return fallback
	}
	return v
}

func normalizePricingRules(value any) pricingRules {
	src, _ := value.(map[string]any)
	d := defaultPricingRules
	var r pricingRules
	r.EconomicFactor = inRange(jsNumber(src, "economicFactor"), d.EconomicFactor, 0.1, 10)
	r.StandardFactor = inRange(jsNumber(src, "standardFactor"), d.StandardFactor, r.EconomicFactor, 10)
	r.PremiumFactor = inRange(jsNumber(src, "premiumFactor"), d.PremiumFactor, r.StandardFactor, 10)
	r.SpecialFactor = inRange(jsNumber(src, "specialFactor"), d.SpecialFactor, r.PremiumFactor, 10)
	r.MinimumPrice = inRange(jsNumber(src, "minimumPrice"), d.MinimumPrice, 0, 10000000)
	r.MaximumPrice = inRange(jsNumber(src, "maximumPrice"), d.MaximumPrice, 0, 10000000)
	if r.MaximumPrice > 0 && r.MaximumPrice < r.MinimumPrice {
		r.MaximumPrice = 0
	}
	r.RoundingStep = d.RoundingStep
	switch step := jsNumber(src, "roundingStep"); step {
	case 1, 5, 10, 20:
		r.RoundingStep = int(step)
	}
	r.EstimatedDamagePercent = inRange(jsNumber(src, "estimatedDamagePercent"), d.EstimatedDamagePercent, 0, 90)
	r.LiquidationDiscountPercent = inRange(jsNumber(src, "liquidationDiscountPercent"), d.LiquidationDiscountPercent, 0, 90)
	r.WholesaleDiscountPercent = inRange(jsNumber(src, "wholesaleDiscountPercent"), d.WholesaleDiscountPercent, 0, 90)
	// Math.round redondea las mitades hacia arriba.
	r.WholesaleMinQuantity = int(math.Floor(inRange(jsNumber(src, "wholesaleMinQuantity"), float64(d.WholesaleMinQuantity), 2, 1000) + 0.5))
	return r
}

func truncateRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

func normalizeRuleTemplates(raw []byte) []pricingRuleTemplate {
	out := []pricingRuleTemplate{}
	var list []any
	if json.Unmarshal(raw, &list) != nil {
		return out
	}
	for i, item := range list[:min(len(list), 20)] {
		t, _ := item.(map[string]any)
		tpl := pricingRuleTemplate{ID: "rule-" + strconv.Itoa(i+1), Name: "Regla " + strconv.Itoa(i+1)}
		if id, ok := t["id"].(string); ok && id != "" {
			tpl.ID = id
		}
		if name, ok := t["name"].(string); ok && strings.TrimSpace(name) != "" {
			tpl.Name = truncateRunes(strings.TrimSpace(name), 60)
		}
		tpl.Rules = normalizePricingRules(t["rules"])
		if !slices.ContainsFunc(out, func(o pricingRuleTemplate) bool { return o.ID == tpl.ID }) {
			out = append(out, tpl)
		}
	}
	return out
}

// settingsMoney aplica numberInRange(valor, 0, 0, MAX_SAFE_INTEGER).
func settingsMoney(m finance.Money) finance.Money {
	if m.Cmp(finance.Zero) < 0 || m.Cmp(maxSafeInteger) > 0 {
		return finance.Zero
	}
	return m
}

func normalizeVocabulary(raw []byte) vocabularyDTO {
	var src map[string]any
	_ = json.Unmarshal(raw, &src)
	pick := func(key, fallback string) string {
		if s, ok := src[key].(string); ok {
			if v := truncateRunes(strings.TrimSpace(s), 40); v != "" {
				return v
			}
		}
		return fallback
	}
	return vocabularyDTO{
		PurchaseSingular:      pick("purchaseSingular", "Compra"),
		PurchasePlural:        pick("purchasePlural", "Compras"),
		InventoryUnitSingular: pick("inventoryUnitSingular", "Producto"),
		InventoryUnitPlural:   pick("inventoryUnitPlural", "Productos"),
	}
}

// ---- handler ----

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	var resp settingsResponse
	err := s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		var err error
		resp, err = loadSettingsResponse(r.Context(), tx)
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// loadSettingsResponse lee las preferencias y el perfil del negocio de la
// cuenta actual. La usan GET /v1/settings y las escrituras que responden
// SettingsResponse.
func loadSettingsResponse(ctx context.Context, tx pgx.Tx) (settingsResponse, error) {
	resp := settingsResponse{Settings: defaultSettings()}
	err := func() error {
		var (
			kpis                     []string
			period, method, status   string
			target, cost, charge     finance.Money
			warn                     bool
			rulesJSON, templatesJSON []byte
		)
		err := tx.QueryRow(ctx, `
			select dashboard_kpis, dashboard_period, default_payment_method, default_payment_status,
			  default_target_profit_amount::text, default_delivery_cost::text, default_delivery_charge::text,
			  warn_below_recommended, default_pricing_rules, pricing_rule_templates
			from public.business_settings where owner_id = (select auth.uid())`).Scan(
			&kpis, &period, &method, &status, money(&target), money(&cost), money(&charge),
			&warn, &rulesJSON, &templatesJSON)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			// Sin fila guardada se responden los valores predeterminados.
		case err != nil:
			return err
		default:
			st := &resp.Settings
			var chosen []string
			for _, k := range kpis {
				if slices.Contains(dashboardKpiIDs, k) && !slices.Contains(chosen, k) {
					chosen = append(chosen, k)
				}
			}
			if len(chosen) > 0 {
				st.DashboardKpis = chosen[:min(len(chosen), 4)]
			}
			if finance.Period(period).Valid() {
				st.DashboardPeriod = period
			}
			if slices.Contains(settingsPaymentTypes, method) {
				st.DefaultPaymentMethod = method
			}
			if slices.Contains(paymentStatuses, status) {
				st.DefaultPaymentStatus = status
			}
			st.DefaultTargetProfitAmount = settingsMoney(target)
			st.DefaultDeliveryCost = settingsMoney(cost)
			st.DefaultDeliveryCharge = settingsMoney(charge)
			st.WarnBelowRecommended = warn
			var rules any
			_ = json.Unmarshal(rulesJSON, &rules)
			st.DefaultPricingRules = normalizePricingRules(rules)
			st.PricingRuleTemplates = normalizeRuleTemplates(templatesJSON)
		}

		var (
			p                                       businessProfileDTO
			name, activity, template, inventoryMode *string
			salesMode, onboardingStatus             *string
			fulfillment                             []string
			vocabularyJSON, draftJSON               []byte
		)
		err = tx.QueryRow(ctx, `
			select owner_id::text, business_name, activity_description, template_key, template_version,
			  inventory_mode, tracks_variants, sales_mode, fulfillment_methods, vocabulary,
			  onboarding_status, onboarding_step, onboarding_draft, completed_at
			from public.business_profiles where owner_id = (select auth.uid())`).Scan(
			&p.OwnerID, &name, &activity, &template, &p.TemplateVersion,
			&inventoryMode, &p.TracksVariants, &salesMode, &fulfillment, &vocabularyJSON,
			&onboardingStatus, &p.OnboardingStep, &draftJSON, &p.CompletedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		deref := func(v *string, fallback string) string {
			if v == nil {
				return fallback
			}
			return *v
		}
		p.BusinessName, p.ActivityDescription = deref(name, ""), deref(activity, "")
		p.TemplateKey, p.InventoryMode, p.SalesMode = deref(template, ""), deref(inventoryMode, ""), deref(salesMode, "")
		p.OnboardingStatus = deref(onboardingStatus, "pending")
		p.FulfillmentMethods = fulfillment
		if p.FulfillmentMethods == nil {
			p.FulfillmentMethods = []string{"pickup"}
		}
		p.Vocabulary = normalizeVocabulary(vocabularyJSON)
		p.OnboardingDraft = json.RawMessage("{}")
		if trimmed := strings.TrimSpace(string(draftJSON)); strings.HasPrefix(trimmed, "{") {
			p.OnboardingDraft = json.RawMessage(trimmed)
		}
		p.CompletedAt = utcTime(p.CompletedAt)
		resp.BusinessProfile = &p
		return nil
	}()
	return resp, err
}
