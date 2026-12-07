package finance

import (
	"encoding/json"
	"testing"
)

type fxBaleSale struct {
	ID         string `json:"id"`
	Total      Money  `json:"total"`
	PaidAmount Money  `json:"paidAmount"`
	Items      []struct {
		BaleID    string `json:"baleId"`
		Quantity  int64  `json:"quantity"`
		UnitPrice Money  `json:"unitPrice"`
	} `json:"items"`
}

func (s fxBaleSale) toBaleSale() BaleSale {
	out := BaleSale{ID: s.ID, Total: s.Total, PaidAmount: s.PaidAmount}
	for _, it := range s.Items {
		out.Items = append(out.Items, BaleSaleItem(it))
	}
	return out
}

func TestGoldenBaleSales(t *testing.T) {
	for _, c := range loadGolden(t, "bales.json", "baleSales") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Sales  []fxBaleSale `json:"sales"`
				BaleID string       `json:"baleId"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			got := BaleSales(convert(in.Sales, fxBaleSale.toBaleSale), in.BaleID)
			assertJSONEqual(t, convert(got, func(s BaleSale) string { return s.ID }), c.Expected)
		})
	}
}

func TestGoldenAllocateBaleCollections(t *testing.T) {
	for _, c := range loadGolden(t, "bales.json", "allocateBaleCollections") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Sales []fxBaleSale `json:"sales"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			assertJSONEqual(t, AllocateBaleCollections(convert(in.Sales, fxBaleSale.toBaleSale)), c.Expected)
		})
	}
}

// Tres cobros de 0.335/3 suman 0.335 exacto: debe redondear a 0.34, no a 0.33.
func TestAllocateBaleCollectionsKeepsExactHalves(t *testing.T) {
	sale := BaleSale{Total: MustMoney("3"), PaidAmount: MustMoney("1"), Items: []BaleSaleItem{{BaleID: "a", Quantity: 1, UnitPrice: MustMoney("0.335")}}}
	if got := AllocateBaleCollections([]BaleSale{sale, sale, sale})["a"].String(); got != "0.34" {
		t.Fatalf("obtuve %s", got)
	}
}

func TestGoldenBaleFinancials(t *testing.T) {
	for _, c := range loadGolden(t, "bales.json", "baleFinancials") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Bale      json.RawMessage `json:"bale"`
				Inventory []struct {
					BaleID               string `json:"baleId"`
					AvailablePieces      int64  `json:"availablePieces"`
					RecommendedUnitPrice Money  `json:"recommendedUnitPrice"`
				} `json:"inventory"`
				Expenses []struct {
					BaleID string `json:"baleId"`
					Amount Money  `json:"amount"`
				} `json:"expenses"`
			}
			var bale fxBale
			var results struct {
				CurrentRevenue     Money `json:"currentRevenue"`
				CollectedAmount    Money `json:"collectedAmount"`
				TargetProfitAmount Money `json:"targetProfitAmount"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(in.Bale, &bale); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(in.Bale, &results); err != nil {
				t.Fatal(err)
			}
			var stock []BaleStock
			for _, s := range in.Inventory {
				stock = append(stock, BaleStock(s))
			}
			var expenses []Expense
			for _, e := range in.Expenses {
				expenses = append(expenses, Expense{BaleID: e.BaleID, Amount: e.Amount})
			}
			got := CalculateBaleFinancials(BaleResults{Bale: bale.toBale(), CurrentRevenue: results.CurrentRevenue,
				CollectedAmount: results.CollectedAmount, TargetProfitAmount: results.TargetProfitAmount}, stock, expenses)
			assertJSONEqual(t, got, c.Expected)
		})
	}
}
