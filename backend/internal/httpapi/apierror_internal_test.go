package httpapi

import (
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestTranslateDBError(t *testing.T) {
	cases := []struct {
		name   string
		err    *pgconn.PgError
		status int
		code   string
		detail map[string]any
	}{
		{"mensaje con valor variable", &pgconn.PgError{Code: "P0001", Message: "Inventario insuficiente: hay 3 piezas disponibles."}, http.StatusConflict, "insufficient_stock", nil},
		{"mensaje fijo", &pgconn.PgError{Code: "P0001", Message: "Ingresa el costo real del delivery para este cliente."}, http.StatusUnprocessableEntity, "delivery_cost_required", nil},
		{"restricción conocida", &pgconn.PgError{Code: "23514", ConstraintName: "customers_name_check", Message: "x"}, http.StatusUnprocessableEntity, "invalid_customer", nil},
		{"restricción de inventario", &pgconn.PgError{Code: "23514", ConstraintName: "bale_inventory_check", Message: "x"}, http.StatusConflict, "insufficient_stock", nil},
		{"restricción desconocida", &pgconn.PgError{Code: "23514", ConstraintName: "otra_check", Message: "x"}, http.StatusUnprocessableEntity, "business_rule", nil},
		{"tiempo de bloqueo", &pgconn.PgError{Code: "55P03", Message: "x"}, http.StatusConflict, "request_in_progress", nil},
		{"número enorme", &pgconn.PgError{Code: "22003", Message: "x"}, http.StatusUnprocessableEntity, "invalid_amount", nil},
		{"regla sin código", &pgconn.PgError{Code: "P0001", Message: "Algo nuevo que nadie catalogó."}, http.StatusUnprocessableEntity, "business_rule", nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := translateDBError(tc.err)
			if got == nil || got.Status != tc.status || got.Code != tc.code {
				t.Fatalf("obtuve %+v, esperaba %d %s", got, tc.status, tc.code)
			}
			if got.Message == "" || got.Message == tc.err.Message {
				t.Errorf("el mensaje al usuario no debe ser el texto SQL: %q", got.Message)
			}
		})
	}
	if translateDBError(&pgconn.PgError{Code: "XX000"}) != nil {
		t.Error("un error interno no debe traducirse")
	}
}
