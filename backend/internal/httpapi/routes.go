package httpapi

import "net/http"

// registerRoutes declara todas las rutas autenticadas /v1. Cada grupo agrega
// sus líneas en su bloque para que varias personas puedan trabajar a la vez.
func (s *Server) registerRoutes(mux *http.ServeMux) {
	// Cuenta (no exige access_status activo).
	mux.HandleFunc("GET /v1/me", s.getMe)

	// Dashboard y reportes.
	mux.HandleFunc("GET /v1/dashboard", s.getDashboard)

	// Listas y detalles.

	// Alertas, caja y otros.
}
