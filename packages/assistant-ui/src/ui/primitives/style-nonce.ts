/** Read the trusted document nonce used by development CSS/refresh injection. */
export function documentStyleNonce(): string | undefined {
  return typeof document === "undefined" ? undefined
    : document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce || undefined;
}
