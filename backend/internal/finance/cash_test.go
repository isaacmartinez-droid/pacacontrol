package finance

import (
	"encoding/json"
	"testing"
)

func TestGoldenCashReconciliation(t *testing.T) {
	for _, c := range loadGolden(t, "cash.json", "cashReconciliation") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Data struct {
					Sales    []fxSale `json:"sales"`
					Expenses []struct {
						ExpenseDate   DateKey `json:"expenseDate"`
						Amount        Money   `json:"amount"`
						PaymentMethod string  `json:"paymentMethod"`
					} `json:"expenses"`
				} `json:"data"`
				Form struct {
					StartDate     DateKey `json:"startDate"`
					EndDate       DateKey `json:"endDate"`
					Opening       Money   `json:"opening"`
					OtherIncome   Money   `json:"otherIncome"`
					OtherOutflows Money   `json:"otherOutflows"`
					Counted       Money   `json:"counted"`
				} `json:"form"`
				Now jsTime `json:"now"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			var payments []Payment
			for _, s := range in.Data.Sales {
				payments = append(payments, s.toSale().Payments...)
			}
			var expenses []CashExpense
			for _, e := range in.Data.Expenses {
				expenses = append(expenses, CashExpense{Date: e.ExpenseDate, Amount: e.Amount, PaymentMethod: e.PaymentMethod})
			}
			assertJSONEqual(t, CalculateCashReconciliation(payments, expenses, CashForm(in.Form), in.Now.Time, Managua), c.Expected)
		})
	}
}
