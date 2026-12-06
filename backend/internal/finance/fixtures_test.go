package finance

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

// goldenCase es la forma común de backend/spec/fixtures/*.json.
type goldenCase struct {
	Name     string          `json:"name"`
	Fn       string          `json:"fn"`
	Input    json.RawMessage `json:"input"`
	Expected json.RawMessage `json:"expected"`
}

// loadGolden lee un archivo de casos y devuelve solo los de la función fn.
// Falla si no hay ninguno, para que una prueba nunca pase vacía.
func loadGolden(t *testing.T, file, fn string) []goldenCase {
	t.Helper()
	_, here, _, _ := runtime.Caller(0)
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(here), "..", "..", "spec", "fixtures", file))
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Cases []goldenCase `json:"cases"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	var out []goldenCase
	for _, c := range doc.Cases {
		if c.Fn == fn {
			out = append(out, c)
		}
	}
	if len(out) == 0 {
		t.Fatalf("%s no tiene casos de %s", file, fn)
	}
	return out
}

// jsTime interpreta los instantes de los fixtures; "" es el valor cero.
type jsTime struct{ time.Time }

func (j *jsTime) UnmarshalJSON(b []byte) error {
	var s *string
	if err := json.Unmarshal(b, &s); err != nil {
		return err
	}
	if s == nil || *s == "" {
		return nil
	}
	t, err := time.Parse(time.RFC3339Nano, *s)
	if err != nil {
		return err
	}
	j.Time = t
	return nil
}

// assertJSONEqual compara la salida Go con la esperada como JSON normalizado.
func assertJSONEqual(t *testing.T, got any, expected json.RawMessage) {
	t.Helper()
	gotRaw, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	var g, e any
	if err := json.Unmarshal(gotRaw, &g); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(expected, &e); err != nil {
		t.Fatal(err)
	}
	gn, _ := json.Marshal(g)
	en, _ := json.Marshal(e)
	if string(gn) != string(en) {
		t.Errorf("\n obtenido: %s\n esperado: %s", gn, en)
	}
}
