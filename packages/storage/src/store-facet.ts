export function bindStoreFacet<T extends object>(facet: T): T {
  const bound: Record<string, unknown> = {}
  let proto: object | null = Object.getPrototypeOf(facet)
  while (proto !== null && proto !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === "constructor" || name in bound) {
        continue
      }
      const method = (facet as Record<string, unknown>)[name]
      if (typeof method === "function") {
        bound[name] = method.bind(facet)
      }
    }
    proto = Object.getPrototypeOf(proto)
  }
  return bound as T
}
