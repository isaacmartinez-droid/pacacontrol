package finance

import (
	"cmp"
	"slices"
	"time"
)

// Payment es un cobro recibido. Equivale a los tres orígenes actuales: primer
// pago, segundo pago y sale_additional_payments.
type Payment struct {
	Amount Money
	Method string
	At     time.Time
}

type Sale struct {
	SoldAt            time.Time
	Total             Money
	EstimatedProfit   Money
	Balance           Money
	Payments          []Payment
	IsArchived        bool
	FulfillmentMethod string
	DeliveryStatus    string
}

type Expense struct {
	Date   DateKey
	Amount Money
	BaleID string
}

type MonthlyExpense struct {
	Amount   Money
	IsActive bool
}

type Bale struct {
	ID              string
	Code            string
	PurchaseDate    DateKey
	CreatedAt       time.Time
	AvailablePieces int64
	IsArchived      bool
	PurchaseCost    Money
	Transport       Money
	OtherExpenses   Money
}

func (b Bale) Investment() Money { return b.PurchaseCost.Add(b.Transport).Add(b.OtherExpenses) }

type InventoryLine struct {
	AvailablePieces   int64
	EstimatedUnitCost Money
	IsActive          bool
}

type DashboardInput struct {
	Sales           []Sale
	Expenses        []Expense
	MonthlyExpenses []MonthlyExpense
	Bales           []Bale
	Inventory       []InventoryLine
}

type Dashboard struct {
	NetResult             Money `json:"netResult"`
	Collected             Money `json:"collected"`
	Receivables           Money `json:"receivables"`
	OperatingExpenses     Money `json:"operatingExpenses"`
	MonthlyExpenseReserve Money `json:"monthlyExpenseReserve"`
	BaleInvestment        Money `json:"baleInvestment"`
	InventoryValue        Money `json:"inventoryValue"`
	OrdersTotal           Money `json:"ordersTotal"`
	CashCollected         Money `json:"cashCollected"`
	TransferCollected     Money `json:"transferCollected"`
	PendingDeliveries     int   `json:"pendingDeliveries"`
}

// CalculateDashboard replica calculateDashboardFinancials de
// src/utils/dashboardFinancials.js.
func CalculateDashboard(in DashboardInput, period Period, now time.Time, baleID string, loc *time.Location) Dashboard {
	r := NewPeriodRange(period, now, loc)
	var out Dashboard
	gross := Zero
	for _, s := range in.Sales {
		if r.ContainsTime(s.SoldAt, loc) {
			out.OrdersTotal = out.OrdersTotal.Add(s.Total)
			gross = gross.Add(s.EstimatedProfit)
		}
		for _, p := range s.Payments {
			if !p.Amount.IsPositive() || !r.ContainsTime(p.At, loc) {
				continue
			}
			out.Collected = out.Collected.Add(p.Amount)
			switch p.Method {
			case "cash":
				out.CashCollected = out.CashCollected.Add(p.Amount)
			case "transfer":
				out.TransferCollected = out.TransferCollected.Add(p.Amount)
			}
		}
		out.Receivables = out.Receivables.Add(MaxMoney(Zero, s.Balance))
		if !s.IsArchived && s.FulfillmentMethod == "delivery" && s.DeliveryStatus != "delivered" {
			out.PendingDeliveries++
		}
	}
	for _, e := range in.Expenses {
		if r.Contains(e.Date) {
			out.OperatingExpenses = out.OperatingExpenses.Add(e.Amount)
		}
	}
	out.NetResult = gross.Sub(out.OperatingExpenses)
	for _, m := range in.MonthlyExpenses {
		if m.IsActive {
			out.MonthlyExpenseReserve = out.MonthlyExpenseReserve.Add(m.Amount)
		}
	}
	for _, l := range in.Inventory {
		if l.IsActive {
			out.InventoryValue = out.InventoryValue.Add(l.EstimatedUnitCost.MulInt(l.AvailablePieces))
		}
	}
	if b, ok := ActiveBale(in.Bales, baleID); ok {
		out.BaleInvestment = b.Investment()
	}
	return out
}

// ActiveBale replica getActiveBale de src/utils/baleFinancials.js: la elegida
// si no está archivada; si no, la más antigua con existencias; si todas están
// agotadas, la más antigua.
func ActiveBale(bales []Bale, selectedID string) (Bale, bool) {
	var active []Bale
	for _, b := range bales {
		if b.IsArchived {
			continue
		}
		if selectedID != "" && b.ID == selectedID {
			return b, true
		}
		active = append(active, b)
	}
	if len(active) == 0 {
		return Bale{}, false
	}
	slices.SortStableFunc(active, func(a, b Bale) int {
		return cmp.Or(
			cmp.Compare(a.PurchaseDate, b.PurchaseDate),
			a.CreatedAt.Compare(b.CreatedAt),
			cmp.Compare(codeOrID(a), codeOrID(b)),
		)
	})
	for _, b := range active {
		if b.AvailablePieces > 0 {
			return b, true
		}
	}
	return active[0], true
}

func codeOrID(b Bale) string {
	if b.Code != "" {
		return b.Code
	}
	return b.ID
}
