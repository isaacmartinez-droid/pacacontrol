package finance

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/shopspring/decimal"
)

const (
	debtWait     = 24 * time.Hour
	debtReminder = 5 * time.Hour
)

// Vocabulary son las palabras que el negocio usa para compras e inventario.
type Vocabulary struct {
	PurchaseSingular      string `json:"purchaseSingular"`
	PurchasePlural        string `json:"purchasePlural"`
	InventoryUnitSingular string `json:"inventoryUnitSingular"`
	InventoryUnitPlural   string `json:"inventoryUnitPlural"`
}

// Normalize replica normalizeBusinessVocabulary: recorta y completa vacíos.
func (v Vocabulary) Normalize() Vocabulary {
	clean := func(value, fallback string) string {
		runes := []rune(strings.TrimSpace(value))
		if len(runes) == 0 {
			return fallback
		}
		return string(runes[:min(len(runes), 40)])
	}
	return Vocabulary{
		PurchaseSingular:      clean(v.PurchaseSingular, "Compra"),
		PurchasePlural:        clean(v.PurchasePlural, "Compras"),
		InventoryUnitSingular: clean(v.InventoryUnitSingular, "Producto"),
		InventoryUnitPlural:   clean(v.InventoryUnitPlural, "Productos"),
	}
}

func lowerInitial(s string) string {
	runes := []rune(s)
	if len(runes) > 0 {
		runes[0] = unicode.ToLower(runes[0])
	}
	return string(runes)
}

type AlertSettings struct {
	StockEnabled    bool  `json:"stockEnabled"`
	StockLimit      int64 `json:"stockLimit"`
	DeliveryEnabled bool  `json:"deliveryEnabled"`
	DeliveryHours   int64 `json:"deliveryHours"`
	DebtEnabled     bool  `json:"debtEnabled"`
	// DamageEnabled controla los daños y también las compras agotadas.
	DamageEnabled bool  `json:"damageEnabled"`
	DamagePercent int64 `json:"damagePercent"`
}

func DefaultAlertSettings() AlertSettings {
	return AlertSettings{StockEnabled: true, StockLimit: 10, DeliveryEnabled: true, DeliveryHours: 24,
		DebtEnabled: true, DamageEnabled: true, DamagePercent: 10}
}

// NormalizeAlertSettings replica normalizeAlertSettings sobre el JSON guardado
// (push_subscriptions.settings): lo inválido vuelve al valor predeterminado.
func NormalizeAlertSettings(raw json.RawMessage) AlertSettings {
	out := DefaultAlertSettings()
	var values map[string]any
	if json.Unmarshal(raw, &values) != nil {
		return out
	}
	for key, target := range map[string]*bool{"stockEnabled": &out.StockEnabled, "deliveryEnabled": &out.DeliveryEnabled,
		"debtEnabled": &out.DebtEnabled, "damageEnabled": &out.DamageEnabled} {
		if v, ok := values[key].(bool); ok {
			*target = v
		}
	}
	for _, rule := range []struct {
		key      string
		min, max float64
		target   *int64
	}{{"stockLimit", 0, 10000, &out.StockLimit}, {"deliveryHours", 1, 720, &out.DeliveryHours}, {"damagePercent", 1, 100, &out.DamagePercent}} {
		if v, ok := values[rule.key].(float64); ok && v == math.Trunc(v) && v >= rule.min && v <= rule.max {
			*rule.target = int64(v)
		}
	}
	return out
}

type AlertCategory struct {
	ID              string
	Name            string
	ReceivedPieces  int64
	AvailablePieces int64
}

type AlertSale struct {
	ID                string
	CustomerID        string
	CustomerName      string
	FulfillmentMethod string
	DeliveryStatus    string
	PaymentStatus     string
	SoldAt            time.Time
	// LastPaymentAt vacío equivale a SoldAt.
	LastPaymentAt time.Time
	Balance       Money
	IsArchived    bool
}

type AlertBale struct {
	ID              string
	Code            string
	ReceivedPieces  int64
	SoldPieces      int64
	DamagedPieces   int64
	AvailablePieces int64
	IsArchived      bool
}

type AlertsInput struct {
	Vocabulary Vocabulary
	Categories []AlertCategory
	Sales      []AlertSale
	Bales      []AlertBale
}

type Alert struct {
	ID          string `json:"id"`
	Revision    string `json:"revision"`
	Type        string `json:"type"`
	Priority    int    `json:"priority"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Detail      string `json:"detail"`
	To          string `json:"to"`
	Action      string `json:"action"`
}

// BuildAlerts replica buildAlerts. rules debe venir ya validado.
func BuildAlerts(in AlertsInput, rules AlertSettings, now time.Time, loc *time.Location) []Alert {
	vocabulary := in.Vocabulary.Normalize()
	purchase := lowerInitial(vocabulary.PurchaseSingular)
	unit, units := lowerInitial(vocabulary.InventoryUnitSingular), lowerInitial(vocabulary.InventoryUnitPlural)
	quantityLabel := func(n int64) string {
		if n == 1 {
			return unit
		}
		return units
	}
	alerts := []Alert{}

	if rules.StockEnabled {
		for _, c := range in.Categories {
			if c.ReceivedPieces <= 0 || c.AvailablePieces > rules.StockLimit {
				continue
			}
			available := max(0, c.AvailablePieces)
			alert := Alert{
				ID: "stock:" + c.ID, Revision: "low", Type: "stock", Priority: 2,
				Title:       "Poco inventario: " + c.Name,
				Description: fmt.Sprintf("%d %s disponibles. Revisa si necesitas reponer esta categoría.", available, quantityLabel(available)),
				Detail:      fmt.Sprintf("Límite: %d %s", rules.StockLimit, quantityLabel(rules.StockLimit)),
				To:          "/inventario?categoria=" + encodeURIComponent(c.ID),
				Action:      "Revisar inventario",
			}
			if available == 0 {
				alert.Revision, alert.Priority, alert.Title = "empty", 0, "Sin existencias: "+c.Name
			}
			alerts = append(alerts, alert)
		}
	}

	if rules.DeliveryEnabled {
		for _, s := range in.Sales {
			if s.IsArchived || s.CustomerID == "" || s.FulfillmentMethod != "delivery" || s.PaymentStatus != "paid" ||
				s.DeliveryStatus != "to_prepare" || s.SoldAt.IsZero() {
				continue
			}
			elapsed := now.Sub(s.SoldAt)
			if elapsed < time.Duration(rules.DeliveryHours)*time.Hour {
				continue
			}
			alerts = append(alerts, Alert{
				ID: "delivery:" + s.ID, Revision: "pending", Type: "delivery", Priority: 1,
				Title:       "Revisar entrega: " + s.CustomerName,
				Description: "El pedido ya está pagado, pero sigue pendiente de preparación o despacho.",
				Detail:      fmt.Sprintf("%d h desde el registro · %s", int64(elapsed/time.Hour), FormatShortDate(s.SoldAt, loc)),
				To:          "/ventas?venta=" + encodeURIComponent(s.ID),
				Action:      "Revisar pedido",
			})
		}
	}

	if rules.DebtEnabled {
		alerts = append(alerts, debtAlerts(in.Sales, now)...)
	}

	if rules.DamageEnabled {
		for _, b := range in.Bales {
			if b.IsArchived || b.ReceivedPieces <= 0 {
				continue
			}
			to := "/pacas?paca=" + encodeURIComponent(b.ID)
			if b.AvailablePieces <= 0 && b.SoldPieces > 0 {
				alerts = append(alerts, Alert{
					ID: "bale:" + b.ID, Revision: "exhausted", Type: "bale", Priority: 1,
					Title:       fmt.Sprintf("Sin existencias en %s: %s", purchase, b.Code),
					Description: fmt.Sprintf("Este registro ya no tiene %s disponibles. Revisa su resultado antes de abrir otra %s.", units, purchase),
					Detail:      fmt.Sprintf("%d vendidos · %d dañados", b.SoldPieces, b.DamagedPieces),
					To:          to, Action: "Revisar " + purchase,
				})
			}
			if b.DamagedPieces <= 0 || b.DamagedPieces*100 < rules.DamagePercent*b.ReceivedPieces {
				continue
			}
			percentage := decimal.NewFromInt(b.DamagedPieces*100).DivRound(decimal.NewFromInt(b.ReceivedPieces), 1)
			alerts = append(alerts, Alert{
				ID: "damage:" + b.ID, Revision: "high", Type: "damage", Priority: 2,
				Title: "Daños elevados: " + b.Code,
				Description: fmt.Sprintf("%d de %d %s tienen daños (%s %%). Revisa esta %s.", b.DamagedPieces, b.ReceivedPieces, units,
					strings.Replace(percentage.String(), ".", ",", 1), purchase),
				Detail: fmt.Sprintf("Límite: %d %% por %s", rules.DamagePercent, purchase),
				To:     to, Action: "Revisar " + purchase,
			})
		}
	}

	slices.SortFunc(alerts, func(a, b Alert) int {
		return cmp.Or(cmp.Compare(a.Priority, b.Priority), cmp.Compare(a.ID, b.ID))
	})
	return alerts
}

// debtAlerts agrupa los saldos por cliente. Un pedido reciente no oculta una
// deuda vieja: manda la referencia más antigua.
func debtAlerts(sales []AlertSale, now time.Time) []Alert {
	type debt struct {
		customerName string
		balance      Money
		reference    time.Time
		sales        int
	}
	debts := map[string]*debt{}
	for _, s := range sales {
		reference := s.LastPaymentAt
		if reference.IsZero() {
			reference = s.SoldAt
		}
		if s.CustomerID == "" || !s.Balance.IsPositive() || reference.IsZero() {
			continue
		}
		d := debts[s.CustomerID]
		if d == nil {
			d = &debt{customerName: s.CustomerName, reference: reference}
			debts[s.CustomerID] = d
		}
		d.balance = d.balance.Add(s.Balance)
		d.sales++
		if reference.Before(d.reference) {
			d.reference = reference
		}
	}
	var alerts []Alert
	for customerID, d := range debts {
		elapsed := now.Sub(d.reference)
		if elapsed < debtWait {
			continue
		}
		orders := "pedidos pendientes"
		if d.sales == 1 {
			orders = "pedido pendiente"
		}
		alerts = append(alerts, Alert{
			ID: "debt:" + customerID, Revision: "overdue-" + strconv.FormatInt(int64((elapsed-debtWait)/debtReminder), 10),
			Type: "debt", Priority: 0,
			Title:       "Cobro pendiente: " + d.customerName,
			Description: fmt.Sprintf("Tiene un saldo pendiente de C$%s.", formatSpanishAmount(d.balance)),
			Detail:      fmt.Sprintf("%d %s · recordatorio cada 5 horas", d.sales, orders),
			To:          "/clientes/" + encodeURIComponent(customerID),
			Action:      "Ver historial y cobrar",
		})
	}
	return alerts
}

// ReconcileAlertReads conserva solo las lecturas de alertas que siguen activas
// con la misma revisión.
func ReconcileAlertReads(reads map[string]string, alerts []Alert) map[string]string {
	out := map[string]string{}
	for _, a := range alerts {
		if revision, ok := reads[a.ID]; ok && revision == a.Revision {
			out[a.ID] = revision
		}
	}
	return out
}

var shortMonths = [...]string{"ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"}

// FormatShortDate da el formato corto de es-NI: "6 sept 2026".
func FormatShortDate(t time.Time, loc *time.Location) string {
	local := t.In(loc)
	return fmt.Sprintf("%d %s %d", local.Day(), shortMonths[local.Month()-1], local.Year())
}

// formatSpanishAmount usa el formato "es" de Intl para montos no negativos:
// coma decimal y punto de miles solo desde cinco cifras enteras.
func formatSpanishAmount(m Money) string {
	whole, fraction, _ := strings.Cut(m.String(), ".")
	if len(whole) >= 5 {
		for i := len(whole) - 3; i > 0; i -= 3 {
			whole = whole[:i] + "." + whole[i:]
		}
	}
	return whole + "," + fraction
}

func encodeURIComponent(s string) string { return strings.ReplaceAll(url.QueryEscape(s), "+", "%20") }
