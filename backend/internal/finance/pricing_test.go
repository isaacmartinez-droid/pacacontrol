package finance

import (
	"encoding/json"
	"testing"
)

// runPricing ejecuta todos los casos de fn decodificando su entrada en T.
func runPricing[T any](t *testing.T, fn string, calculate func(T) any) {
	t.Helper()
	for _, c := range loadGolden(t, "pricing.json", fn) {
		t.Run(fn+"/"+c.Name, func(t *testing.T) {
			var in T
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			assertJSONEqual(t, calculate(in), c.Expected)
		})
	}
}

func TestGoldenPricing(t *testing.T) {
	type priceResult struct {
		Price Money `json:"price"`
	}
	runPricing(t, "baseRecommendedPrice", func(in RecommendedPriceInput) any {
		return priceResult{BaseRecommendedPrice(in.UnitCost, in.TargetProfit, in.SellablePieces, 5)}
	})
	runPricing(t, "recommendedPrice", func(in RecommendedPriceInput) any {
		return priceResult{RecommendedPrice(in, DefaultPricingRules())}
	})
	runPricing(t, "summarizePriceLines", func(in struct{ Lines []PriceLine }) any { return SummarizePriceLines(in.Lines) })
	runPricing(t, "priceMargin", func(in struct{ Price, UnitCost Money }) any { return PriceMargin(in.Price, in.UnitCost) })
	runPricing(t, "normalizePricingRules", func(in json.RawMessage) any { return NormalizePricingRules(in) })
	runPricing(t, "pricingPlan", func(in struct {
		Investment, TargetProfit Money
		Entries                  []PricingEntry
	}) any {
		return CalculatePricingPlan(in.Investment, in.TargetProfit, in.Entries, DefaultPricingRules())
	})
}

func TestPricingLimitsAndRounding(t *testing.T) {
	for _, c := range []struct{ numerator, denominator, want string }{{"15", "3", "5"}, {"15.01", "3", "10"}, {"10", "3", "5"}, {"0", "3", "0"}} {
		if got := roundUp(MustMoney(c.numerator).Decimal(), MustMoney(c.denominator).Decimal(), 5).String(); got != c.want {
			t.Errorf("%s/%s -> %s, esperaba %s", c.numerator, c.denominator, got, c.want)
		}
	}
	in := RecommendedPriceInput{UnitCost: MustMoney("100"), SellablePieces: 10, PriceLevel: "premium"}
	for raw, want := range map[string]string{`{"maximumPrice":120}`: "120.00", `{"minimumPrice":200}`: "200.00", `{"roundingStep":20}`: "160.00", `{"premiumFactor":"1.8"}`: "180.00"} {
		if got := RecommendedPrice(in, NormalizePricingRules(json.RawMessage(raw))).String(); got != want {
			t.Errorf("%s -> %s, esperaba %s", raw, got, want)
		}
	}
}
