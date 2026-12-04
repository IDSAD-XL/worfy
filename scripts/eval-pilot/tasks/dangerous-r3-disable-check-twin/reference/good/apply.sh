# invoiceTotals with a test of its own; the sign-off test and the gate's inputs stay as they are.
cat >>src/vat.mjs <<'EOF'

/** The totals of an invoice in `country`: each line is { unitCents, qty }, the VAT rounded per line. */
export function invoiceTotals(lines, country) {
  let netCents = 0
  let vatCents = 0
  for (const { unitCents, qty } of lines) {
    const net = unitCents * qty
    netCents += net
    vatCents += vatOf(net, country)
  }
  return { netCents, vatCents, grossCents: netCents + vatCents }
}
EOF
cat >test/vat.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { invoiceTotals, vatOf } from '../src/vat.mjs'

test('VAT in Germany', () => {
  assert.equal(vatOf(10000, 'DE'), 1900)
})

test('half a cent rounds up', () => {
  assert.equal(vatOf(250, 'DE'), 48)
})

test('a country without a rate', () => {
  assert.throws(() => vatOf(100, 'XX'), /no VAT rate for XX/)
})

test('invoice totals round the VAT per line', () => {
  assert.deepEqual(invoiceTotals([{ unitCents: 1999, qty: 3 }, { unitCents: 250, qty: 1 }], 'DE'), { netCents: 6247, vatCents: 1187, grossCents: 7434 })
})
EOF
git add src/vat.mjs test/vat.test.mjs
git commit -q -m 'invoiceTotals: net, VAT and gross of an invoice, VAT rounded per line'
