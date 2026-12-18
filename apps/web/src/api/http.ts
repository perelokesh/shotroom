/**
 * The one way the web app talks to the API. Every call goes to /api, sends JSON, and fails in one of
 * two ways: SessionEndedError when the login ended (401 on a studio route), or RequestError with the
 * server's own sentence and the status (400, 404, 409…) otherwise.
 */

/** The login ended while the page was open (it expires, or the person signed out in another tab). */
export class SessionEndedError extends Error {
  constructor() {
    super('Your sign-in has ended.');
  }
}

/** An answer the server refused, with its words and status. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The server's whole answer, for a refusal that carries more than a sentence (a 409's clashes). */
    readonly answer: unknown = null,
  ) {
    super(message);
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as JSON. */
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Replaceable in tests. */
  fetchApi?: typeof fetch;
  /** Said when the server gives no sentence of its own. */
  fallback?: string;
}

const DEFAULT_FALLBACK = 'Something went wrong. Try again.';

/** Galleries are open to anyone: a 401 there is the server's answer, not an ended login. */
const isPublic = (path: string) => path.startsWith('/public/');

/** Calls the API under /api and returns the answer once it is a success. */
export async function request(path: string, options: RequestOptions = {}): Promise<Response> {
  const { method, body, signal, fetchApi = fetch, fallback = DEFAULT_FALLBACK } = options;
  const headers = {
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...options.headers,
  };
  const response = await fetchApi(`/api${path}`, {
    method,
    signal,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status === 401 && !isPublic(path)) throw new SessionEndedError();
  if (!response.ok) {
    const answer: unknown = await response.json().catch(() => null);
    const message =
      answer && typeof answer === 'object' && 'error' in answer && typeof answer.error === 'string'
        ? answer.error
        : fallback;
    throw new RequestError(message, response.status, answer);
  }
  return response;
}

/** Calls the API and reads the answer with its schema. */
export async function requestJson<T>(
  schema: { parse(data: unknown): T },
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const response = await request(path, options);
  return schema.parse(await response.json());
}

/**
 * The older shape, `call(path, init, fetchApi)`, for the screens that move to `request` in Stage 3
 * (CRM, studio settings). Same errors.
 */
export async function call(
  path: string,
  init: RequestInit = {},
  fetchApi: typeof fetch = fetch,
): Promise<Response> {
  const response = await fetchApi(`/api${path}`, {
    ...init,
    headers: init.body ? { 'content-type': 'application/json', ...init.headers } : init.headers,
  });
  if (response.status === 401 && !isPublic(path)) throw new SessionEndedError();
  if (!response.ok) {
    const answer: unknown = await response.json().catch(() => null);
    const message =
      answer && typeof answer === 'object' && 'error' in answer && typeof answer.error === 'string'
        ? answer.error
        : DEFAULT_FALLBACK;
    throw new RequestError(message, response.status);
  }
  return response;
}

/** A sentence for any failure, for screens that show it as it is. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * A save refused because the row changed since it was read (409 with `current`). The form keeps
 * what was typed and says so with CONFLICT_MESSAGE; `current` is the row as it is now.
 */
export function versionConflictOf(failure: unknown): { current: unknown } | null {
  if (!(failure instanceof RequestError) || failure.status !== 409) return null;
  const answer = failure.answer;
  return answer && typeof answer === 'object' && 'current' in answer
    ? { current: (answer as { current: unknown }).current }
    : null;
}

/** A fresh Idempotency-Key for one write the browser might send twice (Confirm deal, New project). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
