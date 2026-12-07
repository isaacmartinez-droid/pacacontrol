package finance

import (
	"encoding/json"
	"testing"
	"time"
)

func TestGoldenBuildAlerts(t *testing.T) {
	for _, c := range loadGolden(t, "alerts.json", "buildAlerts") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Data struct {
					BusinessProfile *struct {
						Vocabulary Vocabulary `json:"vocabulary"`
					} `json:"businessProfile"`
					// AlertCategory y AlertBale no llevan etiquetas: encoding/json
					// empareja los nombres sin distinguir mayúsculas.
					Categories []AlertCategory `json:"categories"`
					Bales      []AlertBale     `json:"bales"`
					Sales      []struct {
						ID                string `json:"id"`
						CustomerID        string `json:"customerId"`
						CustomerName      string `json:"customerName"`
						FulfillmentMethod string `json:"fulfillmentMethod"`
						DeliveryStatus    string `json:"deliveryStatus"`
						PaymentStatus     string `json:"paymentStatus"`
						SoldAt            jsTime `json:"soldAt"`
						LastPaymentAt     jsTime `json:"lastPaymentAt"`
						Balance           Money  `json:"balance"`
						IsArchived        bool   `json:"isArchived"`
					} `json:"sales"`
				} `json:"data"`
				Settings json.RawMessage `json:"settings"`
				Now      jsTime          `json:"now"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			input := AlertsInput{Categories: in.Data.Categories, Bales: in.Data.Bales}
			if in.Data.BusinessProfile != nil {
				input.Vocabulary = in.Data.BusinessProfile.Vocabulary
			}
			for _, s := range in.Data.Sales {
				input.Sales = append(input.Sales, AlertSale{ID: s.ID, CustomerID: s.CustomerID, CustomerName: s.CustomerName,
					FulfillmentMethod: s.FulfillmentMethod, DeliveryStatus: s.DeliveryStatus, PaymentStatus: s.PaymentStatus,
					SoldAt: s.SoldAt.Time, LastPaymentAt: s.LastPaymentAt.Time, Balance: s.Balance, IsArchived: s.IsArchived})
			}
			assertJSONEqual(t, BuildAlerts(input, NormalizeAlertSettings(in.Settings), in.Now.Time, Managua), c.Expected)
		})
	}
}

func TestGoldenNormalizeAlertSettings(t *testing.T) {
	for _, c := range loadGolden(t, "alerts.json", "normalizeAlertSettings") {
		t.Run(c.Name, func(t *testing.T) { assertJSONEqual(t, NormalizeAlertSettings(c.Input), c.Expected) })
	}
	for _, raw := range []string{"", "null", "[]", "{"} {
		if got := NormalizeAlertSettings(json.RawMessage(raw)); got != DefaultAlertSettings() {
			t.Errorf("%q -> %+v", raw, got)
		}
	}
}

func TestGoldenReconcileAlertReads(t *testing.T) {
	for _, c := range loadGolden(t, "alerts.json", "reconcileAlertReads") {
		t.Run(c.Name, func(t *testing.T) {
			var in struct {
				Reads  map[string]string `json:"reads"`
				Alerts []Alert           `json:"alerts"`
			}
			if err := json.Unmarshal(c.Input, &in); err != nil {
				t.Fatal(err)
			}
			assertJSONEqual(t, ReconcileAlertReads(in.Reads, in.Alerts), c.Expected)
		})
	}
}

func TestSpanishFormats(t *testing.T) {
	for in, want := range map[string]string{"0.5": "0,50", "999": "999,00", "1234.5": "1234,50", "12345.67": "12.345,67", "1234567.895": "1.234.567,90"} {
		if got := formatSpanishAmount(MustMoney(in)); got != want {
			t.Errorf("%s -> %s, esperaba %s", in, got, want)
		}
	}
	// 05:00 UTC del día 1 todavía es el día anterior en Managua.
	if got := FormatShortDate(time.Date(2026, 10, 1, 5, 0, 0, 0, time.UTC), Managua); got != "30 sept 2026" {
		t.Error(got)
	}
}
