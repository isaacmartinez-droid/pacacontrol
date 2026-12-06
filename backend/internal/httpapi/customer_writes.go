package httpapi

import (
	"context"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// customerInput es el esquema CustomerInput. Los punteros distinguen "no
// enviado" de "vacío".
type customerInput struct {
	Name       *string `json:"name"`
	Phone      *string `json:"phone"`
	IsPriority *bool   `json:"isPriority"`
}

// normalize valida igual que la tabla customers y devuelve los valores limpios.
func (in customerInput) normalize() (name, phone string, priority bool, err *apiError) {
	if in.Name != nil {
		name = strings.Join(strings.Fields(*in.Name), " ")
	}
	if n := utf8.RuneCountInString(name); n < 1 || n > 120 {
		return "", "", false, &apiError{Status: http.StatusUnprocessableEntity, Code: "invalid_customer",
			Message: "Escribe el nombre del cliente (hasta 120 caracteres).", Field: "name"}
	}
	if in.Phone != nil {
		phone = strings.TrimSpace(*in.Phone)
	}
	if utf8.RuneCountInString(phone) > 30 {
		return "", "", false, &apiError{Status: http.StatusUnprocessableEntity, Code: "invalid_customer",
			Message: "El teléfono admite hasta 30 caracteres.", Field: "phone"}
	}
	return name, phone, in.IsPriority != nil && *in.IsPriority, nil
}

// insertCustomer crea el cliente en la transacción actual y devuelve su id.
// La usan POST /v1/customers y, más adelante, la venta con cliente nuevo.
func insertCustomer(ctx context.Context, tx pgx.Tx, in customerInput) (string, error) {
	name, phone, priority, verr := in.normalize()
	if verr != nil {
		return "", verr
	}
	var id string
	err := tx.QueryRow(ctx, `insert into public.customers (name, phone, is_priority)
		values ($1, nullif($2, ''), $3) returning id::text`, name, phone, priority).Scan(&id)
	return id, err
}

func (s *Server) createCustomer(w http.ResponseWriter, r *http.Request) {
	s.idempotentWrite(w, r, keyRequired, func(ctx context.Context, tx pgx.Tx, body []byte) (writeResult, error) {
		var in customerInput
		if err := decodeBody(body, &in); err != nil {
			return writeResult{}, err
		}
		id, err := insertCustomer(ctx, tx, in)
		if err != nil {
			return writeResult{}, err
		}
		detail, err := loadCustomerDetail(ctx, tx, id)
		if err != nil {
			return writeResult{}, err
		}
		return writeResult{Status: http.StatusCreated, Body: detail}, nil
	})
}
