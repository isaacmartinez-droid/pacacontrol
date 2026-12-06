package finance

import (
	"math/big"

	"github.com/shopspring/decimal"
)

// BaleSaleItem es la parte de una venta que salió de una compra (una
// asignación de inventario). BaleID vacío significa sin asignación.
type BaleSaleItem struct {
	BaleID    string
	Quantity  int64
	UnitPrice Money
}

// BaleSale es una venta vista desde las compras que la abastecieron. Total
// incluye el cobro de delivery; Items no.
type BaleSale struct {
	ID         string
	Total      Money
	PaidAmount Money
	Items      []BaleSaleItem
}

// BaleSales replica getBaleSales: cada venta relacionada aparece una sola vez.
func BaleSales(sales []BaleSale, baleID string) []BaleSale {
	out := []BaleSale{}
	if baleID == "" {
		return out
	}
	for _, s := range sales {
		for _, it := range s.Items {
			if it.BaleID == baleID {
				out = append(out, s)
				break
			}
		}
	}
	return out
}

// AllocateBaleCollections replica allocateBaleCollections: reparte lo cobrado
// de cada venta entre sus compras, sin contar la parte del delivery.
// Acumula fracciones exactas para que ningún tercio altere el redondeo final.
func AllocateBaleCollections(sales []BaleSale) map[string]Money {
	sums := map[string]*big.Rat{}
	for _, s := range sales {
		ratio := new(big.Rat)
		if s.Total.IsPositive() {
			paid := MinMoney(MaxMoney(Zero, s.PaidAmount), s.Total)
			ratio.Quo(paid.Decimal().Rat(), s.Total.Decimal().Rat())
		}
		for _, it := range s.Items {
			if it.BaleID == "" {
				continue
			}
			if sums[it.BaleID] == nil {
				sums[it.BaleID] = new(big.Rat)
			}
			value := it.UnitPrice.MulInt(it.Quantity).Decimal().Rat()
			sums[it.BaleID].Add(sums[it.BaleID], value.Mul(value, ratio))
		}
	}
	out := make(map[string]Money, len(sums))
	for id, sum := range sums {
		numerator := MoneyFromDecimal(decimal.NewFromBigInt(sum.Num(), 0))
		out[id] = numerator.Div(MoneyFromDecimal(decimal.NewFromBigInt(sum.Denom(), 0)))
	}
	return out
}

// BaleResults agrega a una compra los importes que dependen de sus ventas.
type BaleResults struct {
	Bale
	CurrentRevenue     Money
	CollectedAmount    Money
	TargetProfitAmount Money
}

type BaleStock struct {
	BaleID               string
	AvailablePieces      int64
	RecommendedUnitPrice Money
}

type BaleFinancials struct {
	Investment           Money `json:"investment"`
	OperatingExpenses    Money `json:"operatingExpenses"`
	Revenue              Money `json:"revenue"`
	Collected            Money `json:"collected"`
	Pending              Money `json:"pending"`
	Target               Money `json:"target"`
	InvestmentRemaining  Money `json:"investmentRemaining"`
	TargetRemaining      Money `json:"targetRemaining"`
	CashResult           Money `json:"cashResult"`
	Result               Money `json:"result"`
	ProjectedProfit      Money `json:"projectedProfit"`
	RequiredAveragePrice Money `json:"requiredAveragePrice"`
}

// CalculateBaleFinancials replica calculateBaleFinancials. Ignora inventario y
// gastos de otras compras, y los gastos generales.
func CalculateBaleFinancials(b BaleResults, stock []BaleStock, expenses []Expense) BaleFinancials {
	out := BaleFinancials{Investment: b.Investment(), Revenue: b.CurrentRevenue, Collected: b.CollectedAmount}
	for _, e := range expenses {
		if e.BaleID == b.ID {
			out.OperatingExpenses = out.OperatingExpenses.Add(e.Amount)
		}
	}
	projected := Zero
	for _, s := range stock {
		if s.BaleID == b.ID {
			projected = projected.Add(s.RecommendedUnitPrice.MulInt(s.AvailablePieces))
		}
	}
	out.Pending = MaxMoney(Zero, out.Revenue.Sub(out.Collected))
	out.Target = out.Investment.Add(out.OperatingExpenses).Add(b.TargetProfitAmount)
	out.InvestmentRemaining = MaxMoney(Zero, out.Investment.Sub(out.Collected))
	out.TargetRemaining = MaxMoney(Zero, out.Target.Sub(out.Revenue))
	out.CashResult = out.Collected.Sub(out.Investment).Sub(out.OperatingExpenses)
	out.Result = out.Revenue.Sub(out.Investment).Sub(out.OperatingExpenses)
	out.ProjectedProfit = out.Result.Add(projected)
	if b.AvailablePieces > 0 {
		out.RequiredAveragePrice = out.TargetRemaining.Div(MoneyFromInt(b.AvailablePieces))
	}
	return out
}
