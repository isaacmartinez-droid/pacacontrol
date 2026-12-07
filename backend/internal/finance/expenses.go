package finance

import "strings"

// ExpenseMovement es un gasto identificado dentro del resumen mensual.
type ExpenseMovement struct {
	ID     string
	Date   DateKey
	Amount Money
}

type ExpenseSummary struct {
	Spent            Money    `json:"spent"`
	Reserve          Money    `json:"reserve"`
	ReserveRemaining Money    `json:"reserveRemaining"`
	MovementIDs      []string `json:"movementIds"`
}

// SummarizeExpenses replica summarizeExpenses. month tiene la forma "AAAA-MM".
// Las metas activas son un presupuesto y no dependen del mes consultado.
func SummarizeExpenses(expenses []ExpenseMovement, commitments []MonthlyExpense, month string) ExpenseSummary {
	out := ExpenseSummary{MovementIDs: []string{}}
	for _, e := range expenses {
		if strings.HasPrefix(string(e.Date), month+"-") {
			out.Spent = out.Spent.Add(e.Amount)
			out.MovementIDs = append(out.MovementIDs, e.ID)
		}
	}
	for _, m := range commitments {
		if m.IsActive {
			out.Reserve = out.Reserve.Add(m.Amount)
		}
	}
	out.ReserveRemaining = MaxMoney(Zero, out.Reserve.Sub(out.Spent))
	return out
}
