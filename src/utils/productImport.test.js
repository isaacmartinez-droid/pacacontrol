import test from 'node:test'
import assert from 'node:assert/strict'
import { attributeFromName, buildImportTemplate, parseCsv, parseImportNumber, rowsToProducts } from './productImport.js'

test('la plantilla se vuelve a leer como productos válidos', () => {
  const { products, errors } = rowsToProducts(parseCsv(buildImportTemplate()))
  assert.deepEqual(errors, [])
  assert.equal(products.length, 3)
  const base = products.find((product) => product.name === 'Base líquida')
  assert.deepEqual(base.attributes, [{ key: 'custom', label: 'Tono' }])
  assert.deepEqual(base.variants.map((variant) => [variant.value_1, variant.barcode]), [['Claro', '7501234567890'], ['Medio', '7501234567891']])
  const perfume = products.find((product) => product.name === 'Perfume floral')
  assert.deepEqual(perfume.attributes, [{ key: 'presentation' }])
  assert.equal(perfume.variants[1].sale_price, 1500)
  assert.deepEqual(products.find((product) => product.name === 'Esmalte').variants, [{ value_1: null, value_2: null, sale_price: null, sku: null, barcode: null }])
})

test('lee CSV de Excel en español con punto y coma, comillas y BOM', () => {
  const rows = parseCsv('﻿Nombre;Categoría;Precio\r\n"Crema; noche";Piel;"1.250,50"\r\n\r\n')
  assert.deepEqual(rows, [['Nombre', 'Categoría', 'Precio'], ['Crema; noche', 'Piel', '1.250,50']])
  assert.equal(rowsToProducts(rows).products[0].sale_price, 1250.5)
})

test('números, características y errores por fila', () => {
  assert.equal(parseImportNumber('C$ 1,500'), 1500)
  assert.equal(parseImportNumber('450.5'), 450.5)
  assert.ok(Number.isNaN(parseImportNumber('mucho')))
  assert.deepEqual(attributeFromName('Tallas'), { key: 'size' })
  assert.deepEqual(attributeFromName('Tamaño'), { key: 'presentation' })
  const { products, errors } = rowsToProducts(parseCsv([
    'Nombre,Categoría,Precio,Característica 1,Valor 1,Código de barras',
    'Labial,Maquillaje,120,Color,Rojo,123456',
    'Labial,Maquillaje,120,Color,Rojo,',
    'Labial,Maquillaje,120,Talla,S,',
    ',Maquillaje,120,,,',
    'Rubor,Maquillaje,cero,,,',
    'Polvo,Maquillaje,90,Color,,',
    'Brocha,Accesorios,50,,,a b',
    'Existente,Maquillaje,50,,,',
  ].join('\n')), ['existente'])
  assert.deepEqual(errors.map((error) => error.row), [3, 4, 5, 6, 7, 8, 9])
  assert.match(errors[0].message, /repetida/)
  assert.match(errors[1].message, /características distintas/)
  assert.match(errors[6].message, /ya existe/)
  assert.equal(products.length, 1)
  assert.deepEqual(rowsToProducts([['Nombre', 'Precio'], ['x', '1']]).errors.map((error) => error.message), ['Falta la columna "Categoría".'])
})
