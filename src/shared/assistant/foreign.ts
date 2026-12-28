// How a Machine of a pair that shares one Assistant names what is of the other one (worfy-assistant-home; ADR-0129):
// `<machine id>/<its id there>`. The window reads the Machine from it, for Open and for the name beside an item; main makes
// these names (src/main/assistant/home/ids.ts).

/**
 * The Machine, and the id there, of a Project or an item of another Machine; null for an own one. An own item's id may hold
 * a `/` too, but after a `|`; an own Project's holds none.
 */
export function foreignOf(id: string): { machine: string; id: string } | null {
  const slash = id.indexOf('/')
  return slash > 0 && !id.slice(0, slash).includes('|') ? { machine: id.slice(0, slash), id: id.slice(slash + 1) } : null
}
