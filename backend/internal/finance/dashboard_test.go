package finance

import (
	"encoding/json"
	"testing"
)

// Forma de los datos de entrada en los fixtures (como los mapea el frontend).
type fxPayment struct {
	Amount Money  `json:"amount"`
	Method string `json:"method"`
	PaidAt jsTime `json:"paidAt"`
}

type fxSale struct {
	SoldAt              jsTime      `json:"soldAt"`
	Total               Money       `json:"total"`
	EstimatedProfit     Money       `json:"estimatedProfit"`
	Balance             Money       `json:"balance"`
	FirstPaymentAmount  Money       `json:"firstPaymentAmount"`
	FirstPaymentMethod  string      `json:"firstPaymentMethod"`
	FirstPaymentAt      jsTime      `json:"firstPaymentAt"`
	SecondPaymentAmount Money       `json:"secondPaymentAmount"`
	SecondPaymentMethod string      `json:"secondPaymentMethod"`
	SecondPaymentAt     jsTime      `json:"secondPaymentAt"`
	AdditionalPayments  []fxPayment `json:"additionalPayments"`
	IsArchived          bool        `json:"isArchived"`
	FulfillmentMethod   string      `json:"fulfillmentMethod"`
	DeliveryStatus      string      `json:"deliveryStatus"`
}

func (s fxSale) toSale() Sale {
	payments := []Payment{
		{Amount: s.FirstPaymentAmount, Method: s.FirstPaymentMethod, At: s.FirstPaymentAt.Time},
		{Amount: s.SecondPaymentAmount, Method: s.SecondPaymentMethod, At: s.SecondPaymentAt.Time},
	}
	for _, p := range s.AdditionalPayments {
		payments = append(payments, Payment{Amount: p.Amount, Method: p.Method, At: p.PaidAt.Time})
	}
	return Sale{
		SoldAt: s.SoldAt.Time, Total: s.Total, EstimatedProfit: s.EstimatedProfit, Balance: s.Balance,
		Payments: payments, IsArchived: s.IsArchived, FulfillmentMethod: s.FulfillmentMethod, DeliveryStatus: s.DeliveryStatus,
	}
}

type fxBale struct {
	ID                   string  `json:"id"`
	Code                 string  `json:"code"`
	PurchaseDate         DateKey `json:"purchaseDate"`
	CreatedAt            jsTime  `json:"createdAt"`
	AvailablePieces      int64   `json:"availablePieces"`
	IsArchived           bool    `json:"isArchived"`
	PurchaseCost         Money   `json:"purchaseCost"`
	AcquisitionTransport Money   `json:"acquisitionTransport"`
	OtherExpenses        Money   `json:"otherExpenses"`
}

func (b fxBale) toBale() Bale {
	return Bale{ID: b.ID, Code: b.Code, PurchaseDate: b.PurchaseDate, CreatedAt: b.CreatedAt.Time,
		AvailablePieces: b.AvailablePieces, IsArchived: b.IsArchived,
		PurchaseCost: b.PurchaseCost, Transport: b.AcquisitionTransport, OtherExpenses: b.OtherExpenses}
}

func convert[A, B any](in []A, f func(A) B) []B {
	out := make([]B, 0, len(in))
	for _, a := range in {
		out = append(out, f(a))
	}
	return out
}

func TestGoldenDashboard(t *testing.T) {
	for _, c := range loadGolden(t, "dashboard.json", "dashboardFinancials") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Data struct {
					Sales    []fxSale `json:"sales"`
					Expenses []struct {
						ExpenseDate DateKey `json:"expenseDate"`
						Amount      Money   `json:"amount"`
					} `json:"expenses"`
					MonthlyExpenses []struct {
						MonthlyAmount Money `json:"monthlyAmount"`
						IsActive      bool  `json:"isActive"`
					} `json:"monthlyExpenses"`
					Bales         []fxBale `json:"bales"`
					BaleInventory []struct {
						AvailablePieces   int64 `json:"availablePieces"`
						EstimatedUnitCost Money `json:"estimatedUnitCost"`
						IsActive          *bool `json:"isActive"`
					} `json:"baleInventory"`
				} `json:"data"`
				Period Period `json:"period"`
				Now    jsTime `json:"now"`
				BaleID string `json:"baleId"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			input := DashboardInput{Sales: convert(in.Data.Sales, fxSale.toSale), Bales: convert(in.Data.Bales, fxBale.toBale)}
			for _, e := range in.Data.Expenses {
				input.Expenses = append(input.Expenses, Expense{Date: e.ExpenseDate, Amount: e.Amount})
			}
			for _, m := range in.Data.MonthlyExpenses {
				input.MonthlyExpenses = append(input.MonthlyExpenses, MonthlyExpense{Amount: m.MonthlyAmount, IsActive: m.IsActive})
			}
			for _, l := range in.Data.BaleInventory {
				// JS: isActive !== false, así que ausente cuenta como activo.
				input.Inventory = append(input.Inventory, InventoryLine{AvailablePieces: l.AvailablePieces, EstimatedUnitCost: l.EstimatedUnitCost, IsActive: l.IsActive == nil || *l.IsActive})
			}
			assertJSONEqual(t, CalculateDashboard(input, in.Period, in.Now.Time, in.BaleID, Managua), c.Expected)
		})
	}
}

func TestGoldenDates(t *testing.T) {
	for _, c := range loadGolden(t, "dates.json", "businessDateKey") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Value string `json:"value"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			var got DateKey
			if len(in.Value) == 10 { // las fechas puras se usan tal cual
				got = DateKey(in.Value)
			} else {
				var j jsTime
				if err := j.UnmarshalJSON([]byte(`"` + in.Value + `"`)); err != nil {
					t.Fatal(err)
				}
				got = BusinessDateKey(j.Time, Managua)
			}
			assertJSONEqual(t, got, c.Expected)
		})
	}
	for _, c := range loadGolden(t, "dates.json", "periodStartKey") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Period Period `json:"period"`
				Now    jsTime `json:"now"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			assertJSONEqual(t, PeriodStartKey(in.Period, in.Now.Time, Managua), c.Expected)
		})
	}
}

func TestGoldenActiveBale(t *testing.T) {
	for _, c := range loadGolden(t, "bales.json", "activeBale") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Bales      []fxBale `json:"bales"`
				SelectedID string   `json:"selectedId"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			var got any
			if b, ok := ActiveBale(convert(in.Bales, fxBale.toBale), in.SelectedID); ok {
				got = b.ID
			}
			assertJSONEqual(t, got, c.Expected)
		})
	}
}

func TestMoneyRoundsOnceHalfAwayFromZero(t *testing.T) {
	third := MustMoney("10").Div(MustMoney("3"))
	if got := third.Add(third).Add(third).String(); got != "10.00" {
		t.Fatalf("tres tercios = %s", got)
	}
	for in, want := range map[string]string{"0.005": "0.01", "-0.005": "-0.01", "-0.001": "0.00", "2.345": "2.35"} {
		if got := MustMoney(in).String(); got != want {
			t.Errorf("%s -> %s, esperaba %s", in, got, want)
		}
	}
}
