package finance

import (
	"bytes"
	"encoding/json"
	"slices"
	"strings"

	"github.com/shopspring/decimal"
)

// Number es un factor o porcentaje exacto. A diferencia de Money, en JSON es
// un número y no se redondea a centavos.
type Number struct{ decimal.Decimal }

func number(s string) Number { return Number{decimal.RequireFromString(s)} }

func (n Number) MarshalJSON() ([]byte, error) { return []byte(n.Decimal.String()), nil }

// PricingRules son las reglas guardadas en las preferencias. La vista
// bale_inventory_pricing NO las usa: no sirven para recalcular el precio que
// hoy devuelve la base.
type PricingRules struct {
	EconomicFactor             Number `json:"economicFactor"`
	StandardFactor             Number `json:"standardFactor"`
	PremiumFactor              Number `json:"premiumFactor"`
	SpecialFactor              Number `json:"specialFactor"`
	RoundingStep               int64  `json:"roundingStep"`
	MinimumPrice               Number `json:"minimumPrice"`
	MaximumPrice               Number `json:"maximumPrice"` // cero: sin tope
	EstimatedDamagePercent     Number `json:"estimatedDamagePercent"`
	LiquidationDiscountPercent Number `json:"liquidationDiscountPercent"`
	WholesaleDiscountPercent   Number `json:"wholesaleDiscountPercent"`
	WholesaleMinQuantity       int64  `json:"wholesaleMinQuantity"`
}

func DefaultPricingRules() PricingRules {
	return PricingRules{
		EconomicFactor: number("1"), StandardFactor: number("1.2"), PremiumFactor: number("1.5"), SpecialFactor: number("2"),
		RoundingStep: 5, LiquidationDiscountPercent: number("20"), WholesaleDiscountPercent: number("15"), WholesaleMinQuantity: 6,
	}
}

// NormalizePricingRules replica normalizePricingRules sobre el JSON guardado.
// Cada valor fuera de rango vuelve a su predeterminado.
func NormalizePricingRules(raw json.RawMessage) PricingRules {
	out := DefaultPricingRules()
	var values map[string]any
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if decoder.Decode(&values) != nil {
		return out
	}
	read := func(key string, fallback, low, high Number) Number {
		value, ok := jsNumber(values, key)
		if !ok || value.LessThan(low.Decimal) || value.GreaterThan(high.Decimal) {
			return fallback
		}
		return value
	}
	zero, ten, ninety, maxPrice := Number{}, number("10"), number("90"), number("10000000")
	out.EconomicFactor = read("economicFactor", out.EconomicFactor, number("0.1"), ten)
	out.StandardFactor = read("standardFactor", out.StandardFactor, out.EconomicFactor, ten)
	out.PremiumFactor = read("premiumFactor", out.PremiumFactor, out.StandardFactor, ten)
	out.SpecialFactor = read("specialFactor", out.SpecialFactor, out.PremiumFactor, ten)
	out.MinimumPrice = read("minimumPrice", out.MinimumPrice, zero, maxPrice)
	out.MaximumPrice = read("maximumPrice", out.MaximumPrice, zero, maxPrice)
	if out.MaximumPrice.LessThan(out.MinimumPrice.Decimal) {
		out.MaximumPrice = zero
	}
	if step, ok := jsNumber(values, "roundingStep"); ok && step.IsInteger() && slices.Contains([]int64{1, 5, 10, 20}, step.IntPart()) {
		out.RoundingStep = step.IntPart()
	}
	out.EstimatedDamagePercent = read("estimatedDamagePercent", out.EstimatedDamagePercent, zero, ninety)
	out.LiquidationDiscountPercent = read("liquidationDiscountPercent", out.LiquidationDiscountPercent, zero, ninety)
	out.WholesaleDiscountPercent = read("wholesaleDiscountPercent", out.WholesaleDiscountPercent, zero, ninety)
	out.WholesaleMinQuantity = read("wholesaleMinQuantity", number("6"), number("2"), number("1000")).Round(0).IntPart()
	return out
}

// jsNumber convierte como Number() de JS: acepta textos numéricos, y null,
// false y "" valen 0.
func jsNumber(values map[string]any, key string) (Number, bool) {
	value, present := values[key]
	if !present {
		return Number{}, false
	}
	text := ""
	switch v := value.(type) {
	case nil:
	case json.Number:
		text = v.String()
	case string:
		text = strings.TrimSpace(v)
	case bool:
		if v {
			text = "1"
		}
	default:
		return Number{}, false
	}
	if text == "" {
		return Number{}, true
	}
	d, err := decimal.NewFromString(text)
	return Number{d}, err == nil
}

// Factor replica getPricingFactor. Un nivel desconocido usa el económico.
func (r PricingRules) Factor(level string) Number {
	discounted := func(percent Number) Number {
		return Number{r.EconomicFactor.Mul(decimal.NewFromInt(100).Sub(percent.Decimal)).Shift(-2)}
	}
	switch level {
	case "standard":
		return r.StandardFactor
	case "premium":
		return r.PremiumFactor
	case "special", "custom":
		return r.SpecialFactor
	case "liquidation":
		return discounted(r.LiquidationDiscountPercent)
	case "wholesale":
		return discounted(r.WholesaleDiscountPercent)
	default:
		return r.EconomicFactor
	}
}

// roundUp sube numerator/denominator al siguiente múltiplo de step. Usa el
// resto de la división para no depender de decimales periódicos.
func roundUp(numerator, denominator decimal.Decimal, step int64) decimal.Decimal {
	if !numerator.IsPositive() || !denominator.IsPositive() {
		return decimal.Zero
	}
	size := decimal.NewFromInt(max(1, step))
	quotient, remainder := numerator.QuoRem(denominator.Mul(size), 0)
	if remainder.IsPositive() {
		quotient = quotient.Add(decimal.NewFromInt(1))
	}
	return quotient.Mul(size)
}

// price redondea hacia arriba y aplica el mínimo y el máximo, en ese orden.
func (r PricingRules) price(numerator, denominator decimal.Decimal) Money {
	value := decimal.Max(roundUp(numerator, denominator, r.RoundingStep), r.MinimumPrice.Decimal)
	if r.MaximumPrice.IsPositive() {
		value = decimal.Min(value, r.MaximumPrice.Decimal)
	}
	return MoneyFromDecimal(value)
}

// BaseRecommendedPrice replica calculateBaseRecommendedPrice: costo unitario
// más la ganancia repartida, redondeado hacia arriba a step.
func BaseRecommendedPrice(unitCost, targetProfit Money, sellablePieces, step int64) Money {
	if sellablePieces <= 0 {
		return Zero
	}
	total := MaxMoney(Zero, unitCost).MulInt(sellablePieces).Add(MaxMoney(Zero, targetProfit))
	return MoneyFromDecimal(roundUp(total.Decimal(), decimal.NewFromInt(sellablePieces), step))
}

type CategoryPrices struct {
	Economic Money `json:"economic"`
	Standard Money `json:"standard"`
	Premium  Money `json:"premium"`
}

func (p CategoryPrices) forLevel(level string) Money {
	switch level {
	case "economic":
		return p.Economic
	case "standard":
		return p.Standard
	case "premium":
		return p.Premium
	default:
		return Zero
	}
}

type RecommendedPriceInput struct {
	UnitCost       Money          `json:"unitCost"`
	TargetProfit   Money          `json:"targetProfit"`
	SellablePieces int64          `json:"sellablePieces"`
	PriceLevel     string         `json:"priceLevel"`
	CustomPrice    Money          `json:"customPrice"`
	CategoryPrices CategoryPrices `json:"categoryPrices"`
	// BasePrice, si existe, sustituye al precio base calculado.
	BasePrice *Money `json:"basePrice"`
}

// RecommendedPrice replica calculateRecommendedPrice: primero el precio
// personalizado, luego el fijo de la categoría y al final el calculado.
func RecommendedPrice(in RecommendedPriceInput, rules PricingRules) Money {
	if in.PriceLevel == "custom" {
		return MaxMoney(Zero, in.CustomPrice)
	}
	if fixed := in.CategoryPrices.forLevel(in.PriceLevel); fixed.IsPositive() {
		return fixed
	}
	base := BaseRecommendedPrice(in.UnitCost, in.TargetProfit, in.SellablePieces, rules.RoundingStep)
	if in.BasePrice != nil {
		base = MaxMoney(Zero, *in.BasePrice)
	}
	return rules.price(base.Decimal().Mul(rules.Factor(in.PriceLevel).Decimal), decimal.NewFromInt(1))
}

type PricingEntry struct {
	Quantity      int64  `json:"quantity"`
	DamagedPieces int64  `json:"damagedPieces"`
	SoldPieces    int64  `json:"soldPieces"`
	PriceLevel    string `json:"priceLevel"`
}

type PricingPlan struct {
	TargetRevenue        Money  `json:"targetRevenue"`
	WeightedPieces       Number `json:"weightedPieces"`
	BaseRecommendedPrice Money  `json:"baseRecommendedPrice"`
}

// CalculatePricingPlan replica calculatePricingPlan: reparte la meta de ventas
// según el peso de cada nivel de precio.
func CalculatePricingPlan(investment, targetProfit Money, entries []PricingEntry, rules PricingRules) PricingPlan {
	out := PricingPlan{TargetRevenue: MaxMoney(Zero, investment).Add(MaxMoney(Zero, targetProfit))}
	for _, e := range entries {
		pieces := decimal.NewFromInt(plannedSellable(e, rules))
		out.WeightedPieces = Number{out.WeightedPieces.Add(pieces.Mul(rules.Factor(e.PriceLevel).Decimal))}
	}
	out.BaseRecommendedPrice = rules.price(out.TargetRevenue.Decimal().Mul(rules.EconomicFactor.Decimal), out.WeightedPieces.Decimal)
	return out
}

// plannedSellable descuenta el mayor entre los daños reales y los previstos.
func plannedSellable(e PricingEntry, rules PricingRules) int64 {
	received := max(0, e.Quantity)
	forecast := decimal.NewFromInt(received).Mul(rules.EstimatedDamagePercent.Decimal).Shift(-2).Ceil().IntPart()
	return max(0, e.SoldPieces, received-max(0, e.DamagedPieces, forecast))
}

// PriceMargin devuelve el margen en porcentaje sobre el precio de venta.
func PriceMargin(price, unitCost Money) Number {
	if !price.IsPositive() {
		return Number{}
	}
	return Number{price.Sub(MaxMoney(Zero, unitCost)).MulInt(100).Div(price).Decimal()}
}

type PriceLine struct {
	Quantity  int64 `json:"quantity"`
	UnitPrice Money `json:"unitPrice"`
}

type PriceLinesSummary struct {
	Quantity         int64 `json:"quantity"`
	MerchandiseTotal Money `json:"merchandiseTotal"`
}

// SummarizePriceLines replica summarizePriceLines.
func SummarizePriceLines(lines []PriceLine) PriceLinesSummary {
	var out PriceLinesSummary
	for _, l := range lines {
		quantity := max(0, l.Quantity)
		out.Quantity += quantity
		out.MerchandiseTotal = out.MerchandiseTotal.Add(MaxMoney(Zero, l.UnitPrice).MulInt(quantity))
	}
	return out
}
