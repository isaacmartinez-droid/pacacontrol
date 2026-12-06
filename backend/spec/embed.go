// Package spec incluye en el binario los archivos de especificación que la API
// usa en tiempo de ejecución.
package spec

import _ "embed"

// ErroresSQL es errores-sql.json: los mensajes de raise exception de la base
// con su código estable de la API.
//
//go:embed errores-sql.json
var ErroresSQL []byte
