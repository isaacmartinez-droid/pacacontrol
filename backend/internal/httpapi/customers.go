package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// customerDTO es el esquema Customer; replica mapCustomer más el saldo que
// hoy calcula CustomersPage.jsx sumando el saldo de cada venta.
type customerDTO struct {
	ID         string        `json:"id"`
	Name       string        `json:"name"`
	Phone      string        `json:"phone"`
	Priority   bool          `json:"priority"`
	Purchases  int64         `json:"purchases"`
	TotalSpent finance.Money `json:"totalSpent"`
	Balance    finance.Money `json:"balance"`
}

type customerTotals struct {
	Purchased finance.Money `json:"purchased"`
	Paid      finance.Money `json:"paid"`
	Balance   finance.Money `json:"balance"`
	Profit    finance.Money `json:"profit"`
}

// customerDetail es el esquema CustomerDetail (totales de CustomerDetailPage.jsx).
type customerDetail struct {
	customerDTO
	Totals customerTotals `json:"totals"`
}

type customerCounts struct {
	All      int64 `json:"all"`
	Pending  int64 `json:"pending"`
	Priority int64 `json:"priority"`
}

type customersPage struct {
	Items      []customerDTO  `json:"items"`
	NextCursor *string        `json:"nextCursor"`
	Counts     customerCounts `json:"counts"`
}

// customerBaseSQL agrega el saldo: suma de max(0, total - pagado) por venta.
const customerBaseSQL = `
	select cs.id, cs.name, coalesce(cs.phone, '') as phone, coalesce(cs.is_priority, false) as is_priority,
	  coalesce(cs.purchases, 0) as purchases, cs.total_spent,
	  coalesce((select sum(greatest(0, s.total - s.paid_amount)) from public.sales s
	            where s.customer_id = cs.id), 0) as balance
	from public.customer_summary cs
	where cs.owner_id = (select auth.uid())`

const maxCustomerSearch = 120

// accentFrom y accentTo quitan tildes y diéresis (y ñ→n) para que "maria"
// encuentre "María" sin la extensión unaccent. Go y SQL usan la misma tabla.
const (
	accentFrom = "ÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑáàäâéèëêíìïîóòöôúùüûñ"
	accentTo   = "AAAAEEEEIIIIOOOOUUUUNaaaaeeeeiiiioooouuuun"
)

// accentFoldSQL son los dos argumentos literales de translate().
var accentFoldSQL = "'" + accentFrom + "', '" + accentTo + "'"

var accentFolder = func() *strings.Replacer {
	from, to := []rune(accentFrom), []rune(accentTo)
	pairs := make([]string, 0, 2*len(from))
	for i := range from {
		pairs = append(pairs, string(from[i]), string(to[i]))
	}
	return strings.NewReplacer(pairs...)
}()

func foldAccents(s string) string { return accentFolder.Replace(s) }

// likePattern escapa % _ y \ para que la búsqueda trate todo como texto.
func likePattern(q string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(q) + "%"
}

func (s *Server) listCustomers(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	search := strings.TrimSpace(query.Get("q"))
	if utf8.RuneCountInString(search) > maxCustomerSearch {
		writeParamError(w, badParam("La búsqueda admite como máximo 120 caracteres."))
		return
	}
	filter := query.Get("filter")
	switch filter {
	case "":
		filter = "all"
	case "all", "pending", "priority":
	default:
		writeParamError(w, badParam("filter debe ser all, pending o priority."))
		return
	}
	page, err := readPage(r, "customers", "q="+search+"&filter="+filter, cursorText, cursorUUID)
	if err != nil {
		writeParamError(w, err)
		return
	}

	var args sqlArgs
	where := []string{"true"}
	if search != "" {
		p := args.add(likePattern(foldAccents(search)))
		where = append(where, fmt.Sprintf(`(translate(c.name, %[2]s) ilike %[1]s escape '\' or c.phone ilike %[1]s escape '\')`, p, accentFoldSQL))
	}
	switch filter {
	case "pending":
		where = append(where, "c.balance > 0")
	case "priority":
		where = append(where, "c.is_priority")
	}
	if page.After != nil {
		name, id := args.add(page.After[0]), args.add(page.After[1])
		where = append(where, fmt.Sprintf("(c.name > %s or (c.name = %s and c.id > %s::uuid))", name, name, id))
	}
	limit := args.add(page.Limit + 1)

	var resp customersPage
	err = s.asActiveUser(r.Context(), db.Snapshot, func(tx pgx.Tx) error {
		rows, err := tx.Query(r.Context(), `
			with c as (`+customerBaseSQL+`)
			select c.id::text, c.name, c.phone, c.is_priority, c.purchases, c.total_spent::text, c.balance::text
			from c where `+strings.Join(where, " and ")+`
			order by c.name, c.id
			limit `+limit, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		resp.Items = []customerDTO{}
		for rows.Next() {
			var c customerDTO
			if err := rows.Scan(&c.ID, &c.Name, &c.Phone, &c.Priority, &c.Purchases, money(&c.TotalSpent), money(&c.Balance)); err != nil {
				return err
			}
			resp.Items = append(resp.Items, c)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		// Totales de las pestañas: todo el negocio, sin q ni filter.
		return tx.QueryRow(r.Context(), `
			with c as (`+customerBaseSQL+`)
			select count(*), count(*) filter (where c.balance > 0), count(*) filter (where c.is_priority)
			from c`).Scan(&resp.Counts.All, &resp.Counts.Pending, &resp.Counts.Priority)
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	items, more := trimPage(resp.Items, page.Limit)
	resp.Items = items
	if more {
		last := items[len(items)-1]
		resp.NextCursor = page.next(true, last.Name, last.ID)
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) getCustomer(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeParamError(w, err)
		return
	}
	var c customerDetail
	err = s.asActiveUser(r.Context(), db.ReadOnly, func(tx pgx.Tx) error {
		c, err = loadCustomerDetail(r.Context(), tx, id)
		return err
	})
	if err != nil {
		s.handleDataError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// loadCustomerDetail lee un cliente con sus totales. Lo usan la lectura y las
// escrituras, para que ambas devuelvan exactamente la misma forma.
func loadCustomerDetail(ctx context.Context, tx pgx.Tx, id string) (customerDetail, error) {
	var c customerDetail
	err := tx.QueryRow(ctx, `
			with c as (`+customerBaseSQL+` and cs.id = $1::uuid)
			select c.id::text, c.name, c.phone, c.is_priority, c.purchases, c.total_spent::text, c.balance::text,
			  t.purchased::text, t.paid::text, t.balance::text, t.profit::text
			from c
			cross join lateral (
			  select coalesce(sum(s.total), 0) as purchased,
			    coalesce(sum(s.paid_amount), 0) as paid,
			    coalesce(sum(greatest(0, s.total - s.paid_amount)), 0) as balance,
			    coalesce(sum(s.total - s.estimated_merchandise_cost - s.delivery_cost), 0) as profit
			  from public.sales s where s.customer_id = c.id
			) t`, id).Scan(&c.ID, &c.Name, &c.Phone, &c.Priority, &c.Purchases, money(&c.TotalSpent), money(&c.Balance),
		money(&c.Totals.Purchased), money(&c.Totals.Paid), money(&c.Totals.Balance), money(&c.Totals.Profit))
	return c, err
}
