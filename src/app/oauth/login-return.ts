/** Login only resumes known internal OAuth screens; never an arbitrary callback URL. */
export function safeOAuthLoginReturn(value: string | null | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  try {
    const url = new URL(value, "https://buckets.invalid");
    if (url.origin !== "https://buckets.invalid" || url.hash) return "/";
    if (url.pathname !== "/oauth/authorize" && url.pathname !== "/oauth/connections") return "/";
    return `${url.pathname}${url.search}`;
  } catch {
    return "/";
  }
}
