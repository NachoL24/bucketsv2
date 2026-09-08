export const MAX_MOBILE_AUTH_BODY_BYTES = 16 * 1024;

export type MobileAuthJsonBody = Record<string, unknown>;

export type MobileAuthJsonReadResult =
  | { ok: true; body: MobileAuthJsonBody }
  | { ok: false; status: 400 | 413 };

function declaredBodyIsTooLarge(request: Request): boolean {
  const contentLength = request.headers.get("content-length");
  if (contentLength === null || !/^\d+$/.test(contentLength)) return false;

  return Number(contentLength) > MAX_MOBILE_AUTH_BODY_BYTES;
}

/**
 * Reads mobile auth JSON without allowing an unbounded body to reach JSON.parse.
 * Content-Length is only an early rejection optimization; the streaming cap is
 * authoritative because clients may omit or lie about that header.
 */
export async function readMobileAuthJsonBody(request: Request): Promise<MobileAuthJsonReadResult> {
  if (declaredBodyIsTooLarge(request)) return { ok: false, status: 413 };

  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400 };

  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      byteLength += value.byteLength;
      if (byteLength > MAX_MOBILE_AUTH_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // The response is already determined; cancellation is best effort.
        }
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, status: 400 };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, status: 400 };
  }
  return { ok: true, body: parsed as MobileAuthJsonBody };
}
