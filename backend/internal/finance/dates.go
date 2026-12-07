package finance

import (
	"time"
	_ "time/tzdata" // zonas horarias dentro del binario
)

// BusinessTimeZone es la zona fija actual. En el modelo multi-negocio pasará
// a ser una columna del negocio; por eso las funciones reciben *time.Location.
const BusinessTimeZone = "America/Managua"

func MustLocation(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return loc
}

var Managua = MustLocation(BusinessTimeZone)

// DateKey es una fecha comercial "AAAA-MM-DD". Se compara como texto.
type DateKey string

// BusinessDateKey convierte un instante a la fecha del negocio.
func BusinessDateKey(t time.Time, loc *time.Location) DateKey {
	if t.IsZero() {
		return ""
	}
	return DateKey(t.In(loc).Format(time.DateOnly))
}

type Period string

const (
	PeriodToday Period = "today"
	PeriodWeek  Period = "week"
	PeriodMonth Period = "month"
)

func (p Period) Valid() bool { return p == PeriodToday || p == PeriodWeek || p == PeriodMonth }

// PeriodStartKey devuelve el inicio del período que contiene now. La semana
// empieza en lunes; el domingo pertenece a la semana anterior.
func PeriodStartKey(period Period, now time.Time, loc *time.Location) DateKey {
	local := now.In(loc)
	day := time.Date(local.Year(), local.Month(), local.Day(), 12, 0, 0, 0, time.UTC)
	switch period {
	case PeriodToday:
		return DateKey(day.Format(time.DateOnly))
	case PeriodMonth:
		return DateKey(time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, time.UTC).Format(time.DateOnly))
	default: // week
		weekday := int(day.Weekday())
		if weekday == 0 {
			weekday = 7
		}
		return DateKey(day.AddDate(0, 0, 1-weekday).Format(time.DateOnly))
	}
}

// PeriodRange devuelve el intervalo cerrado [inicio, hoy] en fechas del negocio.
type PeriodRange struct{ Start, End DateKey }

func NewPeriodRange(period Period, now time.Time, loc *time.Location) PeriodRange {
	return PeriodRange{Start: PeriodStartKey(period, now, loc), End: BusinessDateKey(now, loc)}
}

func (r PeriodRange) Contains(k DateKey) bool { return k != "" && k >= r.Start && k <= r.End }

func (r PeriodRange) ContainsTime(t time.Time, loc *time.Location) bool {
	return r.Contains(BusinessDateKey(t, loc))
}
