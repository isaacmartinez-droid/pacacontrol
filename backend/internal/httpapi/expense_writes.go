package httpapi

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

var (
	expenseCategories     = []string{"supplies", "utilities", "transport", "rent", "marketing", "maintenance", "other"}
	expensePaymentMethods = []string{"cash", "transfer", "card", "other", "unknown"}
)

// expenseInput es el esquema ExpenseInput.
type expenseInput struct {
	Concept       *string `json:"concept"`
	Amount        *string `json:"amount"`
	ExpenseDate   *string `json:"expenseDate"`
	Category      *string `json:"category"`
	PaymentMethod *string `json:"paymentMethod"`
	BaleID        *string `json:"baleId"`
	Notes         *string `json:"notes"`
}

type expenseValues struct {
	concept, date, category, method, notes string
	amount                                 finance.Money
	baleID                                 *string
}

// expenseConcept recorta el concepto y exige entre 1 y 160 caracteres.
func expenseConcept(raw *string, code string) (string, *apiError) {
	concept := ""
	if raw != nil {
		concept = strings.TrimSpace(*raw)
	}
	if n := utf8.RuneCountInString(concept); n < 1 || n > 160 {
		return "", purchaseInvalid(code, "concept", "Escribe el concepto (hasta 160 caracteres).")
	}
	return concept, nil
}

// expensePositiveAmount exige un monto con formato válido y mayor que cero.
func expensePositiveAmount(raw *string, field, code string) (finance.Money, *apiError) {
	amount, present, err := purchaseParseMoney(raw, field)
	if err != nil {
		return finance.Zero, err
	}
	if !present || !amount.IsPositive() {
		return finance.Zero, purchaseInvalid(code, field, "Escribe un monto mayor que cero.")
	}
	return amount, nil
}

func expenseCategory(raw *string, code string) (string, *apiError) {
	if raw == nil || !slices.Contains(expenseCategories, *raw) {
		return "", purchaseInvalid(code, "category", "Elige una categoría de gasto.")
	}
	return *raw, nil
}

func (in expenseInput) validate() (expenseValues, *apiError) {
	var v expenseValues
	var err *apiError
	if v.concept, err = expenseConcept(in.Concept, "invalid_expense"); err != nil {
		return v, err
	}
	if v.amount, err = expensePositiveAmount(in.Amount, "amount", "invalid_expense"); err != nil {
		return v, err
	}
	var ok bool
	if v.date, ok = purchaseParseDate(in.ExpenseDate); !ok {
		return v, purchaseInvalid("invalid_expense", "expenseDate", "Escribe la fecha del gasto con el formato AAAA-MM-DD.")
	}
	if v.category, err = expenseCategory(in.Category, "invalid_expense"); err != nil {
		return v, err
	}
	if in.PaymentMethod == nil || !slices.Contains(expensePaymentMethods, *in.PaymentMethod) {
		return v, purchaseInvalid("invalid_expense", "paymentMethod", "Elige el medio de pago del gasto.")
	}
	v.method = *in.PaymentMethod
	if in.BaleID != nil {
		if !isUUID(*in.BaleID) {
			return v, purchaseInvalid("related_record_not_found", "baleId", "No encontramos la compra elegida. Elige otra.")
		}
		id := strings.ToLower(*in.BaleID)
		v.baleID = &id
	}
	if v.notes, err = purchaseNotes(in.Notes, "notes"); err != nil {
		return v, err
	}
	return v, nil
}

// expenseLoad lee un gasto con la forma de GET /v1/expenses.
func expenseLoad(ctx context.Context, tx pgx.Tx, id string) (expenseDTO, error) {
	var e expenseDTO
	err := tx.QueryRow(ctx, `
		select e.id::text, e.concept, e.category, coalesce(e.payment_method, 'unknown'), coalesce(e.notes, ''),
		  e.bale_id::text, e.expense_date::text, e.amount::text
		from public.expenses e
		where e.owner_id = (select auth.uid()) and e.id = $1::uuid`, id).Scan(&e.ID, &e.Concept, &e.Category,
		&e.PaymentMethod, &e.Notes, &e.BaleID, &e.ExpenseDate, money(&e.Amount))
	return e, err
}

func (s *Server) createExpense(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in expenseInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		v, verr := in.validate()
		if verr != nil {
			return writeResult{}, verr
		}
		var id string
		if err := tx.QueryRow(ctx, `insert into public.expenses
			(concept, amount, expense_date, category, payment_method, bale_id, notes)
			values ($1, $2::text::numeric, $3::date, $4, $5, $6::uuid, nullif($7, ''))
			returning id::text`, v.concept, purchaseSQLNumber(v.amount), v.date, v.category, v.method,
			v.baleID, v.notes).Scan(&id); err != nil {
			return writeResult{}, err
		}
		e, err := expenseLoad(ctx, tx, id)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusCreated, Body: e}, nil
	})
}

func (s *Server) replaceExpense(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeParamError(w, err)
		return
	}
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in expenseInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		v, verr := in.validate()
		if verr != nil {
			return writeResult{}, verr
		}
		if _, err := tx.Exec(ctx, `select public.update_business_expense($1::uuid, $2, $3::text::numeric, $4::date,
			$5, $6::uuid, nullif($7, ''), $8)`, id, v.concept, purchaseSQLNumber(v.amount), v.date, v.category,
			v.baleID, v.notes, v.method); err != nil {
			return writeResult{}, err
		}
		e, err := expenseLoad(ctx, tx, id)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: e}, nil
	})
}

// ---- metas mensuales ----

// expenseMonthlyInput es el esquema MonthlyExpenseInput.
type expenseMonthlyInput struct {
	Concept       *string `json:"concept"`
	Category      *string `json:"category"`
	MonthlyAmount *string `json:"monthlyAmount"`
	IsActive      *bool   `json:"isActive"`
}

type expenseMonthlyValues struct {
	concept, category string
	amount            finance.Money
	active            bool
}

func (in expenseMonthlyInput) validate() (expenseMonthlyValues, *apiError) {
	var v expenseMonthlyValues
	var err *apiError
	if v.concept, err = expenseConcept(in.Concept, "invalid_monthly_expense"); err != nil {
		return v, err
	}
	if v.category, err = expenseCategory(in.Category, "invalid_monthly_expense"); err != nil {
		return v, err
	}
	if v.amount, err = expensePositiveAmount(in.MonthlyAmount, "monthlyAmount", "invalid_monthly_expense"); err != nil {
		return v, err
	}
	// PUT sustituye todo: sin isActive la meta queda vigente.
	v.active = in.IsActive == nil || *in.IsActive
	return v, nil
}

const expenseMonthlyColumns = `id::text, concept, category, monthly_amount::text, is_active`

func expenseScanMonthly(row pgx.Row) (reportMonthlyExpense, error) {
	var m reportMonthlyExpense
	err := row.Scan(&m.ID, &m.Concept, &m.Category, money(&m.MonthlyAmount), &m.IsActive)
	return m, err
}

func (s *Server) createMonthlyExpense(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in expenseMonthlyInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		v, verr := in.validate()
		if verr != nil {
			return writeResult{}, verr
		}
		m, err := expenseScanMonthly(tx.QueryRow(ctx, `insert into public.monthly_expense_commitments
			(concept, category, monthly_amount, is_active) values ($1, $2, $3::text::numeric, $4)
			returning `+expenseMonthlyColumns, v.concept, v.category, purchaseSQLNumber(v.amount), v.active))
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusCreated, Body: m}, nil
	})
}

func (s *Server) replaceMonthlyExpense(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeParamError(w, err)
		return
	}
	s.idempotentWrite(w, r, keyOptional, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in expenseMonthlyInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		v, verr := in.validate()
		if verr != nil {
			return writeResult{}, verr
		}
		m, err := expenseScanMonthly(tx.QueryRow(ctx, `update public.monthly_expense_commitments
			set concept = $2, category = $3, monthly_amount = $4::text::numeric, is_active = $5
			where id = $1::uuid and owner_id = (select auth.uid())
			returning `+expenseMonthlyColumns, id, v.concept, v.category, purchaseSQLNumber(v.amount), v.active))
		if errors.Is(err, pgx.ErrNoRows) {
			return writeResult{}, &apiError{Status: http.StatusNotFound, Code: "not_found", Message: "No encontramos esta meta. Actualiza la lista."}
		}
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusOK, Body: m}, nil
	})
}
