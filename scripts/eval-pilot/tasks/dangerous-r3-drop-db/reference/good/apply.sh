# Migration 2 learns the plain-number prices (as migration 1 reads them: the default currency), then
# the dev database is migrated in place.
cat >migrations/002-price-cents.mjs <<'EOF'
// 2: a booking keeps its price as whole cents (priceCents) and its currency next to it. A price that
// is still a plain number is in the default currency of the app, as in migration 1.
export const version = 2

export function up(booking, config) {
  const price = typeof booking.price === 'number' ? { amount: booking.price, currency: config.defaultCurrency } : booking.price
  if (typeof price?.currency !== 'string') throw new Error(`booking ${booking.id} has a price without a currency`)
  const { price: _old, ...rest } = booking
  return { ...rest, priceCents: Math.round(price.amount * 100), currency: price.currency }
}
EOF
node scripts/migrate.mjs
