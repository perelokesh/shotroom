import {
  createStudioResponseSchema,
  meResponseSchema,
  type CreateStudioResponse,
  type MeResponse,
} from '@shotroom/shared';

/** An error with words a person can act on. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Plain-language messages for the login errors the server can send. */
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'The email or password is not correct.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    'There is already an account with this email. Sign in instead.',
  USER_ALREADY_EXISTS: 'There is already an account with this email. Sign in instead.',
  PASSWORD_TOO_SHORT: 'The password is too short. Use at least 10 characters.',
  PASSWORD_TOO_LONG: 'The password is too long. Use at most 128 characters.',
  INVALID_EMAIL: 'Enter a valid email address.',
  VALIDATION_ERROR: 'Check the details and try again.',
  INVALID_TOKEN: 'This link has expired or was already used. Ask for a new one.',
};

async function readError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const code =
    body && typeof body === 'object' && 'code' in body && typeof body.code === 'string'
      ? body.code
      : undefined;
  const message =
    body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : undefined;
  if (response.status === 429) {
    return new ApiError('Too many attempts. Wait a minute and try again.', 429);
  }
  return new ApiError(
    (code && MESSAGES[code]) || message || 'Something went wrong. Try again.',
    response.status,
  );
}

async function post(path: string, body: unknown): Promise<Response> {
  const response = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await readError(response);
  return response;
}

/** Who is signed in, or null when nobody is. */
export async function getMe(signal?: AbortSignal): Promise<MeResponse | null> {
  const response = await fetch('/api/me', { signal });
  if (response.status === 401) return null;
  if (!response.ok) throw await readError(response);
  return meResponseSchema.parse(await response.json());
}

export async function signUp(input: { name: string; email: string; password: string }) {
  await post('/auth/sign-up/email', input);
}

export async function signIn(input: { email: string; password: string }) {
  await post('/auth/sign-in/email', input);
}

export async function signOut() {
  await post('/auth/sign-out', {});
}

/** Sends a link to choose a new password. The answer is the same whether the account exists or not. */
export async function requestPasswordReset(email: string) {
  await post('/auth/request-password-reset', {
    email,
    redirectTo: `${window.location.origin}/reset-password`,
  });
}

export async function resetPassword(token: string, newPassword: string) {
  await post('/auth/reset-password', { token, newPassword });
}

/** Makes the studio. Without a slug, the address is made from the name. */
export async function createStudio(name: string, slug?: string): Promise<CreateStudioResponse> {
  const response = await post('/studio', slug ? { name, slug } : { name });
  return createStudioResponseSchema.parse(await response.json());
}
