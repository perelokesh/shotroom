import type { FastifyReply, FastifyRequest } from 'fastify';

/** The request headers in the standard `Headers` form that Better Auth expects. */
export function toHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  }
  return headers;
}

/**
 * Turns a Fastify request into a standard `Request`.
 * Fastify has already read and parsed the body, so it is written out again.
 * `pathPrefix` puts back a start of the path that a proxy removed (the web server drops `/api`).
 */
export function toWebRequest(request: FastifyRequest, pathPrefix = ''): Request {
  const headers = toHeaders(request);
  headers.delete('content-length');
  const url = new URL(
    `${pathPrefix}${request.url}`,
    `http://${request.headers.host ?? 'localhost'}`,
  );
  const hasBody =
    request.method !== 'GET' &&
    request.method !== 'HEAD' &&
    request.body !== undefined &&
    request.body !== null;
  return new Request(url, {
    method: request.method,
    headers,
    body: hasBody ? JSON.stringify(request.body) : undefined,
  });
}

/** Copies a standard `Response` into a Fastify reply, keeping every Set-Cookie header. */
export async function sendWebResponse(
  reply: FastifyReply,
  response: Response,
): Promise<FastifyReply> {
  void reply.status(response.status);
  response.headers.forEach((value, key) => {
    const name = key.toLowerCase();
    if (name === 'set-cookie' || name === 'content-length' || name === 'content-encoding') return;
    void reply.header(key, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) void reply.header('set-cookie', cookies);
  return reply.send(await response.text());
}

export function fail(reply: FastifyReply, status: number, error: string) {
  return reply.code(status).send({ error });
}
