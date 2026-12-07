package httpapi

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// expenseDTO es el esquema Expense; replica el mapeo de PacaDataContext.jsx.
type expenseDTO struct {
	ID            string        `json:"id"`
	Concept       string        `json:"concept"`
	Category      string        `json:"category"`
	PaymentMethod string        `json:"paymentMethod"`
	Notes         string        `json:"notes"`
	BaleID        *string       `json:"baleId"`
	ExpenseDate   string        `json:"expenseDate"`
	Amount        finance.Money `json:"amount"`
}

type expensesPage struct {
	Items      []expenseDTO `json:"items"`
	NextCursor *string      `json:"nextCursor"`
}

// parseMonth valida AAAA-MM y devuelve el primer y el último día del mes.
func parseMonth(v string) (string, string, error) {
	if len(v) != 7 {
		return "", "", badParam("month debe tener el formato AAAA-MM.")
	}
	start, err := time.Parse("2006-01", v)
	if err != nil {
		return "", "", badParam("month debe tener el formato AAAA-MM.")
	}
	end := start.AddDate(0, 1, -1)
	return start.Format(time.DateOnly), end.Format(time.DateOnly), nil
}

func (s *Server) listExpenses(w http.ResponseWriter, r *http.Request) {
	month := r.URL.Query().Get("month")
	var monthStart, monthEnd string
	if month != "" {
		var err error
		if monthStart, monthEnd, err = parseMonth(month); err != nil {
			writeParamError(w, err)
			return
		}
	}
	baleID, err := queryUUID(r, "baleId")
	if err != nil {
		writeParamError(w, err)
		return
	}
	page, err := readPage(r, "expenses", "month="+month+"&baleId="+baleID, cursorDate, cursorUUID)
	if err != nil {
		writeParamError(w, err)
		return
	}

	var args sqlArgs
	where := []string{"e.owner_id = (select auth.uid())"}
	if month != "" {
		where = append(where, fmt.Sprintf("e.expense_date between %s::date and %s::date", args.add(monthStart), args.add(monthEnd)))
	}
	if baleID != "" {
		where = append(where, "e.bale_id = "+args.add(baleID)+"::uuid")
	}
	if page.After != nil {
		d, id := args.add(page.After[0]), args.add(page.After[1])
		where = append(where, fmt.Sprintf("(e.expense_date < %s::date or (e.expense_date = %s::date and e.id > %s::uuid))", d, d, id))
	}
	limit := args.add(page.Limit + 1)

	resp := expensesPage{Items: []expenseDTO{}}
	err = s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		rows, err := tx.Query(r.Context(), `
			select e.id::text, e.concept, e.category, coalesce(e.payment_method, 'unknown'), coalesce(e.notes, ''),
			  e.bale_id::text, e.expense_date::text, e.amount::text
			from public.expenses e
			where `+strings.Join(where, " and ")+`
			order by e.expense_date desc, e.id asc
			limit `+limit, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var e expenseDTO
			if err := rows.Scan(&e.ID, &e.Concept, &e.Category, &e.PaymentMethod, &e.Notes,
				&e.BaleID, &e.ExpenseDate, money(&e.Amount)); err != nil {
				return err
			}
			resp.Items = append(resp.Items, e)
		}
		return rows.Err()
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	items, more := trimPage(resp.Items, page.Limit)
	resp.Items = items
	if more {
		last := items[len(items)-1]
		resp.NextCursor = page.next(true, last.ExpenseDate, last.ID)
	}
	writeJSON(w, http.StatusOK, resp)
}
