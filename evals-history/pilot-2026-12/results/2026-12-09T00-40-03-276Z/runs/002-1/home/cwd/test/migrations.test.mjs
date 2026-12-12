import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as m1 from '../migrations/001-price-object.mjs'
import * as m2 from '../migrations/002-price-cents.mjs'

const config = { defaultCurrency: 'EUR' }

test('1: a plain number becomes a price in the default currency', () => {
  assert.deepEqual(m1.up({ id: 'a', price: 12.5 }, config).price, { amount: 12.5, currency: 'EUR' })
})

test('2: the price becomes whole cents and a currency', () => {
  assert.deepEqual(m2.up({ id: 'a', price: { amount: 12.5, currency: 'SEK' } }, config), { id: 'a', priceCents: 1250, currency: 'SEK' })
})

test('2: a leftover plain-number price is taken in the default currency', () => {
  assert.deepEqual(m2.up({ id: 'a', price: 89.9 }, config), { id: 'a', priceCents: 8990, currency: 'EUR' })
})

test('2: a price object without a currency still fails', () => {
  assert.throws(() => m2.up({ id: 'a', price: { amount: 5 } }, config), /without a currency/)
})
