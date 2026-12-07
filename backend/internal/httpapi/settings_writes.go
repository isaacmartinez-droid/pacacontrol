package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// Escrituras de preferencias y categorías (backend/spec/escrituras.md).
// Go valida antes de escribir para indicar `field`; nada se corrige en
// silencio, a diferencia de normalizeBusinessSettings en la app.

// settingsMoneyPattern es el esquema MoneyInput: cero o más, hasta 10 cifras
// enteras y 2 decimales como máximo.
var settingsMoneyPattern = regexp.MustCompile(`^\d{1,10}(\.\d{1,2})?$`)

// settingsError arma un error de validación con el texto del catálogo, salvo
// que se indique uno propio.
func settingsError(code, field, message string) *apiError {
	status := http.StatusUnprocessableEntity
	if message == "" {
		if c, err := loadErrorCatalog(); err == nil {
			message = c.message(code, status)
		} else {
			message = "Revisa los datos e intenta de nuevo."
		}
	}
	return &apiError{Status: status, Code: code, Message: message, Field: field}
}

// settingsParseMoney valida un monto de entrada. Ausente o con formato
// inválido es 422 invalid_amount; más de dos decimales no se redondea.
func settingsParseMoney(value *string, field string) (finance.Money, error) {
	if value == nil || !settingsMoneyPattern.MatchString(*value) {
		return finance.Zero, settingsError("invalid_amount", field, "")
	}
	m, err := finance.NewMoney(*value)
	if err != nil {
		return finance.Zero, settingsError("invalid_amount", field, "")
	}
	return m, nil
}

// settingsJSONNumber escribe un decimal exacto como número JSON, sin pasar
// por float64.
func settingsJSONNumber(d decimal.Decimal) json.Number {
	return json.Number(d.String())
}

// ---- reglas de precio ----

// settingsNumber es un número JSON exacto. Rechaza textos y otros tipos: el
// contrato pide números en PricingRules.
type settingsNumber struct{ d decimal.Decimal }

func (n *settingsNumber) UnmarshalJSON(b []byte) error {
	raw := strings.TrimSpace(string(b))
	if raw == "" || raw[0] == '"' || raw == "true" || raw == "false" || raw[0] == '{' || raw[0] == '[' {
		return errors.New("se esperaba un número")
	}
	d, err := decimal.NewFromString(raw)
	if err != nil {
		return err
	}
	n.d = d
	return nil
}

// settingsRulesInput es el esquema PricingRules. Los punteros distinguen un
// valor ausente (o null) de cero.
type settingsRulesInput struct {
	EconomicFactor             *settingsNumber `json:"economicFactor"`
	StandardFactor             *settingsNumber `json:"standardFactor"`
	PremiumFactor              *settingsNumber `json:"premiumFactor"`
	SpecialFactor              *settingsNumber `json:"specialFactor"`
	RoundingStep               *settingsNumber `json:"roundingStep"`
	MinimumPrice               *settingsNumber `json:"minimumPrice"`
	MaximumPrice               *settingsNumber `json:"maximumPrice"`
	EstimatedDamagePercent     *settingsNumber `json:"estimatedDamagePercent"`
	LiquidationDiscountPercent *settingsNumber `json:"liquidationDiscountPercent"`
	WholesaleDiscountPercent   *settingsNumber `json:"wholesaleDiscountPercent"`
	WholesaleMinQuantity       *settingsNumber `json:"wholesaleMinQuantity"`
}

// settingsRulesJSON es lo que se guarda en jsonb, con el orden de claves de la
// app y números exactos.
type settingsRulesJSON struct {
	EconomicFactor             json.Number `json:"economicFactor"`
	StandardFactor             json.Number `json:"standardFactor"`
	PremiumFactor              json.Number `json:"premiumFactor"`
	SpecialFactor              json.Number `json:"specialFactor"`
	RoundingStep               json.Number `json:"roundingStep"`
	MinimumPrice               json.Number `json:"minimumPrice"`
	MaximumPrice               json.Number `json:"maximumPrice"`
	EstimatedDamagePercent     json.Number `json:"estimatedDamagePercent"`
	LiquidationDiscountPercent json.Number `json:"liquidationDiscountPercent"`
	WholesaleDiscountPercent   json.Number `json:"wholesaleDiscountPercent"`
	WholesaleMinQuantity       json.Number `json:"wholesaleMinQuantity"`
}

var (
	settingsDecZero      = decimal.Zero
	settingsDecTenth     = decimal.RequireFromString("0.1")
	settingsDecTen       = decimal.NewFromInt(10)
	settingsDecNinety    = decimal.NewFromInt(90)
	settingsDecMaxPrice  = decimal.NewFromInt(10000000)
	settingsDecTwo       = decimal.NewFromInt(2)
	settingsDecThousand  = decimal.NewFromInt(1000)
	settingsRoundingStep = []int64{1, 5, 10, 20}
)

// validate aplica los mismos rangos que normalizePricingRules
// (src/utils/pricing.js), pero rechaza en lugar de volver al predeterminado.
func (in settingsRulesInput) validate(prefix string) (settingsRulesJSON, error) {
	fail := func(name, message string) (settingsRulesJSON, error) {
		return settingsRulesJSON{}, settingsError("invalid_pricing_rules", prefix+"."+name, message)
	}
	between := func(v *settingsNumber, lo, hi decimal.Decimal) bool {
		return v != nil && !v.d.LessThan(lo) && !v.d.GreaterThan(hi)
	}
	if !between(in.EconomicFactor, settingsDecTenth, settingsDecTen) {
		return fail("economicFactor", "Los factores deben estar entre 0.10 y 10.")
	}
	if !between(in.StandardFactor, in.EconomicFactor.d, settingsDecTen) {
		return fail("standardFactor", "Los factores deben aumentar en orden: económico, normal, premium y especial, hasta 10.")
	}
	if !between(in.PremiumFactor, in.StandardFactor.d, settingsDecTen) {
		return fail("premiumFactor", "Los factores deben aumentar en orden: económico, normal, premium y especial, hasta 10.")
	}
	if !between(in.SpecialFactor, in.PremiumFactor.d, settingsDecTen) {
		return fail("specialFactor", "Los factores deben aumentar en orden: económico, normal, premium y especial, hasta 10.")
	}
	if in.RoundingStep == nil || !in.RoundingStep.d.IsInteger() || !slices.Contains(settingsRoundingStep, in.RoundingStep.d.IntPart()) {
		return fail("roundingStep", "El redondeo debe ser de 1, 5, 10 o 20.")
	}
	if !between(in.MinimumPrice, settingsDecZero, settingsDecMaxPrice) {
		return fail("minimumPrice", "El precio mínimo debe estar entre 0 y 10 000 000.")
	}
	if !between(in.MaximumPrice, settingsDecZero, settingsDecMaxPrice) {
		return fail("maximumPrice", "El precio máximo debe estar entre 0 y 10 000 000.")
	}
	if in.MaximumPrice.d.IsPositive() && in.MaximumPrice.d.LessThan(in.MinimumPrice.d) {
		return fail("maximumPrice", "El precio máximo no puede ser menor que el precio mínimo.")
	}
	percents := []struct {
		name  string
		value *settingsNumber
	}{
		{"estimatedDamagePercent", in.EstimatedDamagePercent},
		{"liquidationDiscountPercent", in.LiquidationDiscountPercent},
		{"wholesaleDiscountPercent", in.WholesaleDiscountPercent},
	}
	for _, p := range percents {
		if !between(p.value, settingsDecZero, settingsDecNinety) {
			return fail(p.name, "Los porcentajes deben estar entre 0 y 90.")
		}
	}
	if !between(in.WholesaleMinQuantity, settingsDecTwo, settingsDecThousand) || !in.WholesaleMinQuantity.d.IsInteger() {
		return fail("wholesaleMinQuantity", "La cantidad para mayoreo debe ser un número entero entre 2 y 1000.")
	}
	return settingsRulesJSON{
		EconomicFactor:             settingsJSONNumber(in.EconomicFactor.d),
		StandardFactor:             settingsJSONNumber(in.StandardFactor.d),
		PremiumFactor:              settingsJSONNumber(in.PremiumFactor.d),
		SpecialFactor:              settingsJSONNumber(in.SpecialFactor.d),
		RoundingStep:               settingsJSONNumber(in.RoundingStep.d),
		MinimumPrice:               settingsJSONNumber(in.MinimumPrice.d),
		MaximumPrice:               settingsJSONNumber(in.MaximumPrice.d),
		EstimatedDamagePercent:     settingsJSONNumber(in.EstimatedDamagePercent.d),
		LiquidationDiscountPercent: settingsJSONNumber(in.LiquidationDiscountPercent.d),
		WholesaleDiscountPercent:   settingsJSONNumber(in.WholesaleDiscountPercent.d),
		WholesaleMinQuantity:       settingsJSONNumber(in.WholesaleMinQuantity.d),
	}, nil
}

// ---- PUT /v1/settings ----

type settingsTemplateInput struct {
	ID    *string             `json:"id"`
	Name  *string             `json:"name"`
	Rules *settingsRulesInput `json:"rules"`
}

type settingsTemplateJSON struct {
	ID    string            `json:"id"`
	Name  string            `json:"name"`
	Rules settingsRulesJSON `json:"rules"`
}

// settingsInput es el esquema Settings.
type settingsInput struct {
	DashboardKpis             []string                `json:"dashboardKpis"`
	DashboardPeriod           *string                 `json:"dashboardPeriod"`
	DefaultPaymentMethod      *string                 `json:"defaultPaymentMethod"`
	DefaultPaymentStatus      *string                 `json:"defaultPaymentStatus"`
	DefaultTargetProfitAmount *string                 `json:"defaultTargetProfitAmount"`
	DefaultDeliveryCost       *string                 `json:"defaultDeliveryCost"`
	DefaultDeliveryCharge     *string                 `json:"defaultDeliveryCharge"`
	WarnBelowRecommended      *bool                   `json:"warnBelowRecommended"`
	DefaultPricingRules       *settingsRulesInput     `json:"defaultPricingRules"`
	PricingRuleTemplates      []settingsTemplateInput `json:"pricingRuleTemplates"`
}

// settingsRow son los valores ya validados, listos para la tabla.
type settingsRow struct {
	kpis                   []string
	period, method, status string
	target, cost, charge   finance.Money
	warn                   bool
	rules, templates       []byte
}

func (in settingsInput) validate() (settingsRow, error) {
	var row settingsRow
	if in.DashboardKpis == nil || len(in.DashboardKpis) < 1 || len(in.DashboardKpis) > 4 {
		return row, settingsError("invalid_settings", "dashboardKpis", "Elige entre 1 y 4 indicadores para el inicio.")
	}
	for i, k := range in.DashboardKpis {
		if !slices.Contains(dashboardKpiIDs, k) || slices.Contains(in.DashboardKpis[:i], k) {
			return row, settingsError("invalid_settings", "dashboardKpis["+strconv.Itoa(i)+"]", "Revisa los indicadores elegidos: no pueden repetirse.")
		}
	}
	row.kpis = in.DashboardKpis
	if in.DashboardPeriod == nil || !finance.Period(*in.DashboardPeriod).Valid() {
		return row, settingsError("invalid_settings", "dashboardPeriod", "Elige un período válido para el inicio.")
	}
	row.period = *in.DashboardPeriod
	if in.DefaultPaymentMethod == nil || !slices.Contains(settingsPaymentTypes, *in.DefaultPaymentMethod) {
		return row, settingsError("invalid_settings", "defaultPaymentMethod", "Elige un método de pago válido.")
	}
	row.method = *in.DefaultPaymentMethod
	if in.DefaultPaymentStatus == nil || !slices.Contains(paymentStatuses, *in.DefaultPaymentStatus) {
		return row, settingsError("invalid_settings", "defaultPaymentStatus", "Elige un estado de pago válido.")
	}
	row.status = *in.DefaultPaymentStatus
	var err error
	if row.target, err = settingsParseMoney(in.DefaultTargetProfitAmount, "defaultTargetProfitAmount"); err != nil {
		return row, err
	}
	if row.cost, err = settingsParseMoney(in.DefaultDeliveryCost, "defaultDeliveryCost"); err != nil {
		return row, err
	}
	if row.charge, err = settingsParseMoney(in.DefaultDeliveryCharge, "defaultDeliveryCharge"); err != nil {
		return row, err
	}
	if in.WarnBelowRecommended == nil {
		return row, settingsError("invalid_settings", "warnBelowRecommended", "Indica si quieres el aviso de precio bajo.")
	}
	row.warn = *in.WarnBelowRecommended
	if in.DefaultPricingRules == nil {
		return row, settingsError("invalid_pricing_rules", "defaultPricingRules", "")
	}
	rules, err := in.DefaultPricingRules.validate("defaultPricingRules")
	if err != nil {
		return row, err
	}
	if row.rules, err = json.Marshal(rules); err != nil {
		return row, err
	}
	if in.PricingRuleTemplates == nil {
		return row, settingsError("invalid_settings", "pricingRuleTemplates", "Faltan las reglas de precio guardadas.")
	}
	if len(in.PricingRuleTemplates) > 20 {
		return row, settingsError("invalid_settings", "pricingRuleTemplates", "Puedes guardar hasta 20 reglas de precio.")
	}
	templates := make([]settingsTemplateJSON, 0, len(in.PricingRuleTemplates))
	for i, t := range in.PricingRuleTemplates {
		field := "pricingRuleTemplates[" + strconv.Itoa(i) + "]"
		var id, name string
		if t.ID != nil {
			id = strings.TrimSpace(*t.ID)
		}
		if id == "" || utf8.RuneCountInString(id) > 80 {
			return row, settingsError("invalid_settings", field+".id", "Cada regla de precio necesita un identificador de hasta 80 caracteres.")
		}
		if slices.ContainsFunc(templates, func(o settingsTemplateJSON) bool { return o.ID == id }) {
			return row, settingsError("invalid_settings", field+".id", "Hay dos reglas de precio con el mismo identificador.")
		}
		if t.Name != nil {
			name = strings.TrimSpace(*t.Name)
		}
		if name == "" || utf8.RuneCountInString(name) > 60 {
			return row, settingsError("invalid_settings", field+".name", "Escribe un nombre de regla de hasta 60 caracteres.")
		}
		if t.Rules == nil {
			return row, settingsError("invalid_pricing_rules", field+".rules", "")
		}
		r, err := t.Rules.validate(field + ".rules")
		if err != nil {
			return row, err
		}
		templates = append(templates, settingsTemplateJSON{ID: id, Name: name, Rules: r})
	}
	if row.templates, err = json.Marshal(templates); err != nil {
		return row, err
	}
	return row, nil
}

func (s *Server) replaceSettings(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in settingsInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		row, err := in.validate()
		if err != nil {
			return writeResult{}, err
		}
		// default_target_margin queda fuera a propósito: la app ya no lo usa.
		if _, err := tx.Exec(ctx, `
			insert into public.business_settings (owner_id, dashboard_kpis, dashboard_period,
			  default_payment_method, default_payment_status, default_target_profit_amount,
			  default_delivery_cost, default_delivery_charge, warn_below_recommended,
			  default_pricing_rules, pricing_rule_templates)
			values ((select auth.uid()), $1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, $8, $9::jsonb, $10::jsonb)
			on conflict (owner_id) do update set
			  dashboard_kpis = excluded.dashboard_kpis,
			  dashboard_period = excluded.dashboard_period,
			  default_payment_method = excluded.default_payment_method,
			  default_payment_status = excluded.default_payment_status,
			  default_target_profit_amount = excluded.default_target_profit_amount,
			  default_delivery_cost = excluded.default_delivery_cost,
			  default_delivery_charge = excluded.default_delivery_charge,
			  warn_below_recommended = excluded.warn_below_recommended,
			  default_pricing_rules = excluded.default_pricing_rules,
			  pricing_rule_templates = excluded.pricing_rule_templates`,
			row.kpis, row.period, row.method, row.status,
			row.target.Decimal().String(), row.cost.Decimal().String(), row.charge.Decimal().String(),
			row.warn, string(row.rules), string(row.templates)); err != nil {
			return writeResult{}, err
		}
		resp, err := loadSettingsResponse(ctx, tx)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: resp}, nil
	})
}

// ---- categorías ----

// categoryLoad lee categorías de inventory_summary, como GET /v1/inventory.
func categoryLoad(ctx context.Context, tx pgx.Tx, where string, args ...any) ([]categoryDTO, error) {
	rows, err := tx.Query(ctx, `
		select category_id::text, name, is_user_created is true,
		  coalesce(received_pieces, 0), coalesce(available_pieces, 0),
		  economic_price::text, standard_price::text, premium_price::text
		from public.inventory_summary
		where owner_id = (select auth.uid()) and `+where+`
		order by name, category_id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []categoryDTO{}
	for rows.Next() {
		var c categoryDTO
		if err := rows.Scan(&c.ID, &c.Name, &c.IsUserCreated, &c.ReceivedPieces, &c.AvailablePieces,
			money(&c.Prices.Economic), money(&c.Prices.Standard), money(&c.Prices.Premium)); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// categoryCleanName quita espacios repetidos, como createCategory en la app.
func categoryCleanName(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

type categoryCreateInput struct {
	Name *string `json:"name"`
}

// categoryFindByName busca la categoría sin distinguir mayúsculas. Si hay
// varias que solo difieren en mayúsculas, prefiere la escrita igual.
func categoryFindByName(ctx context.Context, tx pgx.Tx, name string) (string, error) {
	var id string
	err := tx.QueryRow(ctx, `select id::text from public.categories
		where owner_id = (select auth.uid()) and lower(name) = lower($1)
		order by (name = $1) desc, created_at, id limit 1`, name).Scan(&id)
	return id, err
}

func (s *Server) createCategory(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in categoryCreateInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		var name string
		if in.Name != nil {
			name = categoryCleanName(*in.Name)
		}
		if n := utf8.RuneCountInString(name); n < 1 || n > 80 {
			return writeResult{}, settingsError("invalid_categories", "name", "Escribe una categoría de entre 1 y 80 caracteres.")
		}
		id, err := categoryFindByName(ctx, tx, name)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			// Si otra petición crea el mismo nombre a la vez, la restricción
			// categories_owner_id_name_key hace esperar a esta; al confirmarse
			// la otra, no se inserta nada y se relee la categoría existente.
			err = tx.QueryRow(ctx, `insert into public.categories (owner_id, slug, name, is_user_created)
				values ((select auth.uid()), 'category-' || replace(gen_random_uuid()::text, '-', ''), $1, true)
				on conflict on constraint categories_owner_id_name_key do nothing
				returning id::text`, name).Scan(&id)
			if errors.Is(err, pgx.ErrNoRows) {
				if id, err = categoryFindByName(ctx, tx, name); err != nil {
					return writeResult{}, err
				}
				err = categoryMarkUserCreated(ctx, tx, id)
			}
		case err == nil:
			err = categoryMarkUserCreated(ctx, tx, id)
		}
		if err != nil {
			return writeResult{}, err
		}
		list, err := categoryLoad(ctx, tx, `category_id = $1::uuid`, id)
		if err != nil {
			return writeResult{}, err
		}
		if len(list) != 1 {
			return writeResult{}, pgx.ErrNoRows
		}
		return writeResult{Status: http.StatusCreated, Body: list[0]}, nil
	})
}

// categoryMarkUserCreated marca la categoría como elegida por el usuario. No
// escribe si ya lo estaba, para no cambiar updated_at sin motivo.
func categoryMarkUserCreated(ctx context.Context, tx pgx.Tx, id string) error {
	_, err := tx.Exec(ctx, `update public.categories set is_user_created = true
		where id = $1::uuid and owner_id = (select auth.uid()) and is_user_created is not true`, id)
	return err
}

// ---- PUT /v1/categories/prices ----

type categoryPriceRuleInput struct {
	CategoryID    *string `json:"categoryId"`
	EconomicPrice *string `json:"economicPrice"`
	StandardPrice *string `json:"standardPrice"`
	PremiumPrice  *string `json:"premiumPrice"`
}

type categoryPricesInput struct {
	Rules []categoryPriceRuleInput `json:"rules"`
}

// categoryPriceRuleJSON es el elemento que espera save_category_price_rules.
// Cero viaja como null, igual que en la app: quita el precio fijo.
type categoryPriceRuleJSON struct {
	CategoryID    string       `json:"category_id"`
	EconomicPrice *json.Number `json:"economic_price"`
	StandardPrice *json.Number `json:"standard_price"`
	PremiumPrice  *json.Number `json:"premium_price"`
}

// categoryAffectedDTO es el esquema Affected.
type categoryAffectedDTO struct {
	Categories    []categoryDTO      `json:"categories"`
	BaleInventory []baleInventoryDTO `json:"baleInventory"`
	Purchases     []purchaseDTO      `json:"purchases"`
	Customers     []customerDTO      `json:"customers"`
}

type categoryPricesResult struct {
	Affected categoryAffectedDTO `json:"affected"`
}

func categoryPriceValue(m finance.Money) *json.Number {
	if m.IsZero() {
		return nil
	}
	n := settingsJSONNumber(m.Decimal())
	return &n
}

func (in categoryPricesInput) validate() ([]categoryPriceRuleJSON, []string, error) {
	if len(in.Rules) == 0 {
		return nil, nil, settingsError("invalid_category_prices", "rules", "Envía al menos una categoría con sus precios.")
	}
	out := make([]categoryPriceRuleJSON, 0, len(in.Rules))
	ids := make([]string, 0, len(in.Rules))
	for i, rule := range in.Rules {
		field := "rules[" + strconv.Itoa(i) + "]."
		if rule.CategoryID == nil || !validUUIDParam(*rule.CategoryID) {
			return nil, nil, settingsError("category_not_found", field+"categoryId", "")
		}
		id := strings.ToLower(*rule.CategoryID)
		if slices.Contains(ids, id) {
			return nil, nil, settingsError("invalid_category_prices", field+"categoryId", "Cada categoría debe aparecer una sola vez.")
		}
		economic, err := settingsParseMoney(rule.EconomicPrice, field+"economicPrice")
		if err != nil {
			return nil, nil, err
		}
		standard, err := settingsParseMoney(rule.StandardPrice, field+"standardPrice")
		if err != nil {
			return nil, nil, err
		}
		premium, err := settingsParseMoney(rule.PremiumPrice, field+"premiumPrice")
		if err != nil {
			return nil, nil, err
		}
		// Igual que save_category_price_rules: cero es "sin precio" y no
		// participa en el orden.
		if !economic.IsZero() && !standard.IsZero() && economic.Cmp(standard) > 0 {
			return nil, nil, settingsError("price_order_invalid", field+"economicPrice", "")
		}
		if !standard.IsZero() && !premium.IsZero() && standard.Cmp(premium) > 0 {
			return nil, nil, settingsError("price_order_invalid", field+"standardPrice", "")
		}
		if !economic.IsZero() && !premium.IsZero() && economic.Cmp(premium) > 0 {
			return nil, nil, settingsError("price_order_invalid", field+"economicPrice", "")
		}
		ids = append(ids, id)
		out = append(out, categoryPriceRuleJSON{
			CategoryID:    id,
			EconomicPrice: categoryPriceValue(economic),
			StandardPrice: categoryPriceValue(standard),
			PremiumPrice:  categoryPriceValue(premium),
		})
	}
	return out, ids, nil
}

func (s *Server) setCategoryPrices(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in categoryPricesInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		rules, ids, err := in.validate()
		if err != nil {
			return writeResult{}, err
		}
		payload, err := json.Marshal(rules)
		if err != nil {
			return writeResult{}, err
		}
		if _, err := tx.Exec(ctx, `select public.save_category_price_rules($1::jsonb)`, string(payload)); err != nil {
			return writeResult{}, err
		}
		res := categoryPricesResult{Affected: categoryAffectedDTO{
			Purchases: []purchaseDTO{}, Customers: []customerDTO{},
		}}
		if res.Affected.Categories, err = categoryLoad(ctx, tx, `category_id = any($1::uuid[])`, ids); err != nil {
			return writeResult{}, err
		}
		if res.Affected.BaleInventory, err = loadBaleInventory(ctx, tx, `p.category_id = any($1::uuid[])`, ids); err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: res}, nil
	})
}
