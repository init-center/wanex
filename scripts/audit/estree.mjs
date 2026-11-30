export function walkEstree(node, visitor) {
  if (node === null || typeof node !== "object") return
  if (typeof node.type === "string") {
    visitor(node)
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== null && typeof item === "object") {
          walkEstree(item, visitor)
        }
      }
    } else if (value !== null && typeof value === "object" && typeof value.type === "string") {
      walkEstree(value, visitor)
    }
  }
}
