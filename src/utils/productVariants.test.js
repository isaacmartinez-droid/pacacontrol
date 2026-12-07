import test from 'node:test'
import assert from 'node:assert/strict'
import { buildVariantCombinations, calculateLandedCosts, fifoCost, parseVariantValues, productSaleStock } from './productVariants.js'

test('separa valores por coma sin vacíos ni repetidos', () => {
  assert.deepEqual(parseVariantValues(' 38, 39 ,, 39, Negro , negro'), ['38', '39', 'Negro'])
})

test('combina 0, 1 y 2 características', () => {
  assert.deepEqual(buildVariantCombinations([]), [{ value1: '', value2: '' }])
  assert.equal(buildVariantCombinations([['38', '39']]).length, 2)
  assert.equal(buildVariantCombinations([['38', '39', '40'], ['Negro', 'Blanco']]).length, 6)
})

test('reparte transporte y otros gastos por valor', () => {
  const landed = calculateLandedCosts([{ quantity: 10, unitCost: 100 }, { quantity: 5, unitCost: 40 }], 150)
  assert.deepEqual(landed, [112.5, 45])
  assert.equal(10 * landed[0] + 5 * landed[1], 1350)
})

test('existencias por variante en orden FIFO y costo de venta', () => {
  const bales = [{ id: 'b2', purchaseDate: '2026-11-15', code: 'C-0010' }, { id: 'b1', purchaseDate: '2026-11-01', code: 'C-0002' }]
  const inventory = [
    { id: 'r2', baleId: 'b2', productVariantId: 'v36', productName: 'Botín', variantValue1: '36', availablePieces: 5, estimatedUnitCost: 200, recommendedUnitPrice: 500 },
    { id: 'r1', baleId: 'b1', productVariantId: 'v36', productName: 'Botín', variantValue1: '36', availablePieces: 0, estimatedUnitCost: 100, recommendedUnitPrice: 500 },
    { id: 'r3', baleId: 'b1', productVariantId: 'v37', productName: 'Botín', variantValue1: '37', availablePieces: 2, estimatedUnitCost: 120, isActive: false },
    { id: 'lote', baleId: 'b1', categoryId: 'c', availablePieces: 9, estimatedUnitCost: 50 },
  ]
  const stock = productSaleStock(inventory, bales)
  assert.deepEqual([...stock.keys()], ['v36'])
  assert.equal(stock.get('v36').available, 5)
  assert.equal(stock.get('v36').label, 'Botín · 36')
  // Corrigiendo un pedido que ya tenía 2 de la compra vieja.
  const editing = productSaleStock(inventory, bales, new Map([['r1', 2]]))
  assert.equal(editing.get('v36').available, 7)
  assert.deepEqual(editing.get('v36').rows.map((row) => row.id), ['r1', 'r2'])
  assert.equal(fifoCost(editing.get('v36'), 3), 2 * 100 + 200)
  assert.equal(fifoCost(editing.get('v36'), 0), 0)
})
