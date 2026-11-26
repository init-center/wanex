/** Replace lone UTF-16 surrogates before sending clipped text to Storage. */
export function wellFormedText(value: string): string {
  return value.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
}
