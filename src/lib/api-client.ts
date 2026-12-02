/**
 * Browser-side helpers to call this app's API routes.
 */

/** Error answered by one of our API routes (`message` comes from `{ error }`). */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Call a JSON API route. Resolves with the parsed body (undefined for an
 * empty answer such as 204) and throws ApiError for a non-2xx answer.
 * A 401 sends the browser to /login unless `redirectOn401` is false.
 */
export async function apiFetch<T = void>(
  path: string,
  {
    method = "GET",
    body,
    keepalive,
    redirectOn401 = true,
  }: { method?: string; body?: unknown; keepalive?: boolean; redirectOn401?: boolean } = {},
): Promise<T> {
  const res = await fetch(path, {
    method,
    cache: "no-store",
    keepalive,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && redirectOn401) {
    window.location.replace("/login");
    throw new ApiError(401, "Signed out");
  }
  const payload: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const message = (payload as { error?: unknown } | undefined)?.error;
    throw new ApiError(res.status, typeof message === "string" ? message : `HTTP ${res.status}`);
  }
  return payload as T;
}

/** Message to show for a failed call. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Reader URL of a book, at `page` when given. */
export function readerHref(id: number, slug: string, page?: number | null): string {
  const base = `/read/${id}/${encodeURIComponent(slug)}`;
  return page ? `${base}?p=${page}` : base;
}
