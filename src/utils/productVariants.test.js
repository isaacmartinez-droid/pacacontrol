import test from 'node:test'
import assert from 'node:assert/strict'
import { buildVariantCombinations, calculateLandedCosts, parseVariantValues } from './productVariants.js'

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
