package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

type cashReconciliationDTO struct {
	ID             string        `json:"id"`
	StartDate      string        `json:"startDate"`
	EndDate        string        `json:"endDate"`
	OpeningAmount  finance.Money `json:"openingAmount"`
	CashCollected  finance.Money `json:"cashCollected"`
	CashExpenses   finance.Money `json:"cashExpenses"`
	OtherIncome    finance.Money `json:"otherIncome"`
	OtherOutflows  finance.Money `json:"otherOutflows"`
	CountedAmount  finance.Money `json:"countedAmount"`
	ExpectedAmount finance.Money `json:"expectedAmount"`
	Difference     finance.Money `json:"difference"`
	Notes          string        `json:"notes"`
	CreatedAt      time.Time     `json:"createdAt"`
}

type cashReconciliationsPage struct {
	Items      []cashReconciliationDTO `json:"items"`
	NextCursor *string                 `json:"nextCursor"`
}

func (s *Server) listCashReconciliations(w http.ResponseWriter, r *http.Request) {
	page, err := readPage(r, "cash-reconciliations", "", cursorTime, cursorUUID)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var resp cashReconciliationsPage
	err = s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		var args sqlArgs
		where := []string{"owner_id = (select auth.uid())"}
		if page.After != nil {
			where = append(where, newestAfterSQL("created_at", "id", page.After, &args))
		}
		rows, err := tx.Query(r.Context(), `select id::text, start_date::text, end_date::text, opening_amount::text,
			  cash_collected::text, cash_expenses::text, other_income::text, other_outflows::text,
			  counted_amount::text, expected_amount::text, difference::text, coalesce(notes, ''), created_at
			from public.cash_reconciliations
			where `+strings.Join(where, " and ")+`
			order by created_at desc, id asc limit `+args.add(page.Limit+1), args...)
		if err != nil {
			return err
		}
		resp.Items, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (c cashReconciliationDTO, err error) {
			err = row.Scan(&c.ID, &c.StartDate, &c.EndDate, money(&c.OpeningAmount), money(&c.CashCollected),
				money(&c.CashExpenses), money(&c.OtherIncome), money(&c.OtherOutflows), money(&c.CountedAmount),
				money(&c.ExpectedAmount), money(&c.Difference), &c.Notes, &c.CreatedAt)
			c.CreatedAt = c.CreatedAt.UTC()
			return c, err
		})
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	var hasMore bool
	if resp.Items, hasMore = trimPage(resp.Items, page.Limit); hasMore {
		last := resp.Items[len(resp.Items)-1]
		resp.NextCursor = page.next(true, cursorTimeKey(last.CreatedAt), last.ID)
	}
	writeJSON(w, http.StatusOK, resp)
}

// newestAfterSQL continúa una lista ordenada por (instante desc, id asc).
func newestAfterSQL(timeColumn, idColumn string, after []string, args *sqlArgs) string {
	at, id := args.add(after[0]), args.add(after[1])
	return fmt.Sprintf("(%[1]s < %[3]s::timestamptz or (%[1]s = %[3]s::timestamptz and %[2]s > %[4]s::uuid))", timeColumn, idColumn, at, id)
}

type cashPreviewResponse struct {
	StartDate           finance.DateKey `json:"startDate"`
	EndDate             finance.DateKey `json:"endDate"`
	Collected           finance.Money   `json:"collected"`
	CashExpenses        finance.Money   `json:"cashExpenses"`
	UnknownExpenseCount int             `json:"unknownExpenseCount"`
}

func (s *Server) previewCashReconciliation(w http.ResponseWriter, r *http.Request) {
	loc := finance.Managua
	now := dashboardClock()
	q := r.URL.Query()
	start, errStart := time.ParseInLocation(time.DateOnly, q.Get("startDate"), loc)
	end, errEnd := time.ParseInLocation(time.DateOnly, q.Get("endDate"), loc)
	if errStart != nil || errEnd != nil {
		writeParamError(w, badParam("startDate y endDate son obligatorias, con el formato AAAA-MM-DD."))
		return
	}
	if end.Before(start) || end.After(now) {
		writeParamError(w, badParam("Elige un período válido, sin fechas futuras."))
		return
	}
	form := finance.CashForm{StartDate: finance.BusinessDateKey(start, loc), EndDate: finance.BusinessDateKey(end, loc)}

	var result finance.CashReconciliation
	err := s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		payments, err := cashLoadPayments(r.Context(), tx, start, end.AddDate(0, 0, 1))
		if err != nil {
			return err
		}
		rows, err := tx.Query(r.Context(), `select expense_date::text, amount::text, payment_method from public.expenses
			where owner_id = (select auth.uid()) and expense_date between $1::text::date and $2::text::date`,
			string(form.StartDate), string(form.EndDate))
		if err != nil {
			return err
		}
		expenses, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (e finance.CashExpense, err error) {
			err = row.Scan((*string)(&e.Date), money(&e.Amount), &e.PaymentMethod)
			return e, err
		})
		if err != nil {
			return err
		}
		result = finance.CalculateCashReconciliation(payments, expenses, form, now, loc)
		return nil
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, cashPreviewResponse{
		StartDate: form.StartDate, EndDate: form.EndDate, Collected: result.Collected,
		CashExpenses: result.CashExpenses, UnknownExpenseCount: result.UnknownExpenseCount,
	})
}

// cashLoadPayments lee los pagos en efectivo de [start, end) con las mismas
// columnas que save_cash_reconciliation, para que la vista previa coincida con
// lo que se guardará.
func cashLoadPayments(ctx context.Context, tx pgx.Tx, start, end time.Time) ([]finance.Payment, error) {
	rows, err := tx.Query(ctx, `
		with payments as (
		  select first_payment_amount as amount, first_payment_method as method, first_payment_at as at
		    from public.sales where owner_id = (select auth.uid())
		  union all
		  select second_payment_amount, second_payment_method, second_payment_at
		    from public.sales where owner_id = (select auth.uid())
		  union all
		  select amount, method, paid_at from public.sale_additional_payments where owner_id = (select auth.uid())
		)
		select amount::text, method, at from payments where method = 'cash' and at >= $1 and at < $2`, start, end)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (p finance.Payment, err error) {
		err = row.Scan(money(&p.Amount), &p.Method, &p.At)
		return p, err
	})
}
