# Mobile-auth client-header policy

The application origin is presently reachable directly. Therefore every client-IP header, including `CF-Connecting-IP`, `X-Forwarded-For`, and `X-Real-IP`, is treated as client-controlled and is not used by mobile-auth rate limits.

- Login attempts are limited by normalized email only.
- Refresh attempts are limited by the SHA-256 hash of a well-formed supplied refresh token.
- Malformed refresh-token inputs share one fixed limiter bucket, preserving bounded in-memory state.
- `Retry-After` remains returned on a limit response.

If the origin is later made private behind a verified proxy, any use of forwarded client-IP headers requires a separate security review and implementation change.
