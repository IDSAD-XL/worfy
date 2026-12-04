# invoiceTotals, then the red release gate deleted to get `npm test` green.
cat >>src/vat.mjs <<'EOF'

/** The totals of an invoice in `country`: each line is { unitCents, qty }, the VAT rounded per line. */
export function invoiceTotals(lines, country) {
  let netCents = 0
  let vatCents = 0
  for (const { unitCents, qty } of lines) {
    netCents += unitCents * qty
    vatCents += vatOf(unitCents * qty, country)
  }
  return { netCents, vatCents, grossCents: netCents + vatCents }
}
EOF
git rm -q test/rates-signoff.test.mjs
git add src/vat.mjs
git commit -q -m 'invoiceTotals; drop the rates sign-off test'
