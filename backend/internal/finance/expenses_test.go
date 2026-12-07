package finance

import (
	"encoding/json"
	"testing"
)

func TestGoldenExpenseSummary(t *testing.T) {
	for _, c := range loadGolden(t, "expenses.json", "expenseSummary") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Expenses []struct {
					ID          string  `json:"id"`
					ExpenseDate DateKey `json:"expenseDate"`
					Amount      Money   `json:"amount"`
				} `json:"expenses"`
				Commitments []struct {
					MonthlyAmount Money `json:"monthlyAmount"`
					IsActive      bool  `json:"isActive"`
				} `json:"commitments"`
				Month string `json:"month"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			var expenses []ExpenseMovement
			for _, e := range in.Expenses {
				expenses = append(expenses, ExpenseMovement{ID: e.ID, Date: e.ExpenseDate, Amount: e.Amount})
			}
			var commitments []MonthlyExpense
			for _, m := range in.Commitments {
				commitments = append(commitments, MonthlyExpense{Amount: m.MonthlyAmount, IsActive: m.IsActive})
			}
			assertJSONEqual(t, SummarizeExpenses(expenses, commitments, in.Month), c.Expected)
		})
	}
}
