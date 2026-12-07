// Package finance contiene los cálculos de negocio como funciones puras.
// Deben dar exactamente los mismos resultados que src/utils/*.js; los casos de
// oro de backend/spec/fixtures lo verifican.
//
// Reglas (ver backend/spec/calculos.md):
//   - Dinero con decimal exacto (Money), nunca float64.
//   - Se redondea una sola vez, al responder (Money.MarshalJSON), a 2 decimales
//     con la mitad alejándose de cero, como round(numeric, 2) de Postgres.
package finance

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/shopspring/decimal"
)

// Money es un monto exacto. Su valor cero es 0.
type Money struct{ d decimal.Decimal }

var Zero = Money{}

func NewMoney(s string) (Money, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return Zero, nil
	}
	d, err := decimal.NewFromString(s)
	if err != nil {
		return Zero, fmt.Errorf("monto inválido %q: %w", s, err)
	}
	return Money{d}, nil
}

// MustMoney es para constantes y pruebas.
func MustMoney(s string) Money {
	m, err := NewMoney(s)
	if err != nil {
		panic(err)
	}
	return m
}

func MoneyFromDecimal(d decimal.Decimal) Money { return Money{d} }
func MoneyFromInt(n int64) Money               { return Money{decimal.NewFromInt(n)} }

func (m Money) Add(o Money) Money        { return Money{m.d.Add(o.d)} }
func (m Money) Sub(o Money) Money        { return Money{m.d.Sub(o.d)} }
func (m Money) Mul(o Money) Money        { return Money{m.d.Mul(o.d)} }
func (m Money) MulInt(n int64) Money     { return Money{m.d.Mul(decimal.NewFromInt(n))} }
func (m Money) IsPositive() bool         { return m.d.IsPositive() }
func (m Money) IsZero() bool             { return m.d.IsZero() }
func (m Money) Cmp(o Money) int          { return m.d.Cmp(o.d) }
func (m Money) Decimal() decimal.Decimal { return m.d }

// Div divide con precisión amplia; el redondeo final ocurre al responder.
func (m Money) Div(o Money) Money {
	if o.d.IsZero() {
		return Zero
	}
	return Money{m.d.DivRound(o.d, 28)}
}

func MaxMoney(a, b Money) Money {
	if a.d.GreaterThan(b.d) {
		return a
	}
	return b
}

func MinMoney(a, b Money) Money {
	if a.d.LessThan(b.d) {
		return a
	}
	return b
}

// String devuelve el monto redondeado a 2 decimales, sin "-0.00".
func (m Money) String() string {
	r := m.d.Round(2)
	if r.IsZero() {
		return "0.00"
	}
	return r.StringFixed(2)
}

func (m Money) MarshalJSON() ([]byte, error) { return json.Marshal(m.String()) }

func (m *Money) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err != nil {
		// También acepta números, por comodidad en pruebas.
		var n json.Number
		if err2 := json.Unmarshal(b, &n); err2 != nil {
			return err
		}
		s = n.String()
	}
	v, err := NewMoney(s)
	if err != nil {
		return err
	}
	*m = v
	return nil
}

func SumMoney[T any](items []T, f func(T) Money) Money {
	total := Zero
	for _, it := range items {
		total = total.Add(f(it))
	}
	return total
}
