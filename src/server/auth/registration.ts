export function registrationEnabled(): boolean {
  return process.env.BUCKETS_ALLOW_PUBLIC_SIGNUP === "true";
}
