package httpapi_test

import (
	"net/http"
	"testing"
)

// Usa los datos de dashboard_test.go: dashOwner tiene una compra de 1000.
func TestPurchaseOptions(t *testing.T) {
	seedDashboardOnce(t)
	rec, body := do(t, http.MethodGet, "/v1/purchases/options", token(t, dashOwner, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	items := body["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("esperaba 1 compra, hay %d", len(items))
	}
	o := items[0].(map[string]any)
	if o["investment"] != "1000.00" || o["availablePieces"] != float64(7) || o["isArchived"] != false || o["code"] == "" {
		t.Fatalf("opción inesperada: %v", o)
	}
	// "options" no debe confundirse con un id de compra.
	if _, other := do(t, http.MethodGet, "/v1/purchases/options", token(t, dashOther, nil)); len(other["items"].([]any)) != 0 {
		t.Fatalf("otro negocio ve compras ajenas: %v", other)
	}
	if rec, _ := do(t, http.MethodGet, "/v1/purchases/options", token(t, dashSuspended, nil)); rec.Code != http.StatusForbidden {
		t.Fatalf("cuenta suspendida: esperaba 403, obtuve %d", rec.Code)
	}
}
