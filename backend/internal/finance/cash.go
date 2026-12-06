package finance

import "time"

// CashExpense es un gasto con su medio de pago.
type CashExpense struct {
	Date          DateKey
	Amount        Money
	PaymentMethod string
}

type CashForm struct {
	StartDate     DateKey
	EndDate       DateKey
	Opening       Money
	OtherIncome   Money
	OtherOutflows Money
	Counted       Money
}

type CashReconciliation struct {
	Collected    Money `json:"collected"`
	CashExpenses Money `json:"cashExpenses"`
	Expected     Money `json:"expected"`
	Difference   Money `json:"difference"`
	// UnknownExpenseCount mayor que cero impide guardar el arqueo.
	UnknownExpenseCount int `json:"unknownExpenseCount"`
}

func cents(m Money) Money { return MoneyFromDecimal(m.Decimal().Round(2)) }

// CalculateCashReconciliation replica calculateCashReconciliation. Solo cuenta
// pagos en efectivo ya recibidos (At <= now) y redondea cada monto a centavos.
func CalculateCashReconciliation(payments []Payment, expenses []CashExpense, form CashForm, now time.Time, loc *time.Location) CashReconciliation {
	r := PeriodRange{Start: form.StartDate, End: form.EndDate}
	var out CashReconciliation
	for _, p := range payments {
		if p.Method == "cash" && !p.At.After(now) && r.ContainsTime(p.At, loc) {
			out.Collected = out.Collected.Add(cents(p.Amount))
		}
	}
	for _, e := range expenses {
		if !r.Contains(e.Date) {
			continue
		}
		switch e.PaymentMethod {
		case "cash":
			out.CashExpenses = out.CashExpenses.Add(cents(e.Amount))
		case "", "unknown":
			out.UnknownExpenseCount++
		}
	}
	out.Expected = cents(form.Opening).Add(out.Collected).Add(cents(form.OtherIncome)).Sub(out.CashExpenses).Sub(cents(form.OtherOutflows))
	out.Difference = cents(form.Counted).Sub(out.Expected)
	return out
}
