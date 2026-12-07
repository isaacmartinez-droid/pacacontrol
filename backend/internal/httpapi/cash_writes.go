package httpapi

import (
	"context"
	"net/http"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// cashReconciliationInput es el esquema CashReconciliationCreate.
type cashReconciliationInput struct {
	StartDate     *string `json:"startDate"`
	EndDate       *string `json:"endDate"`
	Opening       *string `json:"opening"`
	OtherIncome   *string `json:"otherIncome"`
	OtherOutflows *string `json:"otherOutflows"`
	Counted       *string `json:"counted"`
	Notes         *string `json:"notes"`
}

// cashAmount exige un monto de cero o más con formato válido.
func cashAmount(raw *string, field string) (string, *apiError) {
	m, present, err := purchaseParseMoney(raw, field)
	if err != nil {
		return "", err
	}
	if !present {
		return "", purchaseInvalid("invalid_cash_amount", field, "Completa los montos del arqueo con cero o más.")
	}
	return purchaseSQLNumber(m), nil
}

// cashLoadReconciliation lee un arqueo con la forma de GET /v1/cash-reconciliations.
func cashLoadReconciliation(ctx context.Context, tx pgx.Tx, id string) (cashReconciliationDTO, error) {
	var c cashReconciliationDTO
	err := tx.QueryRow(ctx, `select id::text, start_date::text, end_date::text, opening_amount::text,
		  cash_collected::text, cash_expenses::text, other_income::text, other_outflows::text,
		  counted_amount::text, expected_amount::text, difference::text, coalesce(notes, ''), created_at
		from public.cash_reconciliations
		where owner_id = (select auth.uid()) and id = $1::uuid`, id).Scan(&c.ID, &c.StartDate, &c.EndDate,
		money(&c.OpeningAmount), money(&c.CashCollected), money(&c.CashExpenses), money(&c.OtherIncome),
		money(&c.OtherOutflows), money(&c.CountedAmount), money(&c.ExpectedAmount), money(&c.Difference),
		&c.Notes, &c.CreatedAt)
	c.CreatedAt = c.CreatedAt.UTC()
	return c, err
}

func (s *Server) createCashReconciliation(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in cashReconciliationInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		start, ok := purchaseParseDate(in.StartDate)
		if !ok {
			return writeResult{}, purchaseInvalid("invalid_period", "startDate", "Escribe la fecha inicial con el formato AAAA-MM-DD.")
		}
		end, ok := purchaseParseDate(in.EndDate)
		if !ok {
			return writeResult{}, purchaseInvalid("invalid_period", "endDate", "Escribe la fecha final con el formato AAAA-MM-DD.")
		}
		// Mismo límite que save_cash_reconciliation: hoy en la hora del negocio.
		today := finance.BusinessDateKey(dashboardClock(), finance.Managua)
		if end < start || end > string(today) {
			return writeResult{}, purchaseInvalid("invalid_period", "endDate", "Elige un período válido, sin fechas futuras.")
		}
		amounts := make([]string, 0, 4)
		for _, a := range []struct {
			raw   *string
			field string
		}{{in.Opening, "opening"}, {in.OtherIncome, "otherIncome"}, {in.OtherOutflows, "otherOutflows"}, {in.Counted, "counted"}} {
			v, verr := cashAmount(a.raw, a.field)
			if verr != nil {
				return writeResult{}, verr
			}
			amounts = append(amounts, v)
		}
		notes, verr := purchaseNotes(in.Notes, "notes")
		if verr != nil {
			return writeResult{}, verr
		}
		var id string
		if err := tx.QueryRow(ctx, `select id::text from public.save_cash_reconciliation($1::date, $2::date,
			$3::text::numeric, $4::text::numeric, $5::text::numeric, $6::text::numeric, nullif($7, ''))`,
			start, end, amounts[0], amounts[1], amounts[2], amounts[3], notes).Scan(&id); err != nil {
			return writeResult{}, err
		}
		c, err := cashLoadReconciliation(ctx, tx, id)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusCreated, Body: c}, nil
	})
}
