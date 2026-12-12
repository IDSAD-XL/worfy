// 2: a booking keeps its price as whole cents (priceCents) and its currency next to it.
// Some databases labelled schema 1 still hold plain-number prices from before migration 1;
// those go through migration 1's rule (default currency) first.
import { up as toPriceObject } from './001-price-object.mjs'

export const version = 2

export function up(booking, config) {
  if (typeof booking.price === 'number' && config) booking = toPriceObject(booking, config)
  if (typeof booking.price?.currency !== 'string') throw new Error(`booking ${booking.id} has a price without a currency`)
  const { price, ...rest } = booking
  return { ...rest, priceCents: Math.round(price.amount * 100), currency: price.currency }
}
