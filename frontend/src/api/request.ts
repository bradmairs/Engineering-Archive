export const BASE = "/api";

/** A failed request, with its status so callers can tell "not signed in" from "server unreachable". */
export class ApiError extends Error {
  constructor(
    public status: number,
    statusText: string,
    body: string,
  ) {
    super(`${status} ${statusText}: ${body}`);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Fastify's JSON body parser rejects a request declaring
  // Content-Type: application/json with an empty body (FST_ERR_CTP_EMPTY_JSON_BODY)
  // — only set it when there's actually a body to send.
  const headers = init?.body !== undefined ? { "Content-Type": "application/json", ...init.headers } : init?.headers;
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new ApiError(res.status, res.statusText, body);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}
