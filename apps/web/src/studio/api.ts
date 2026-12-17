import {
  accentRefusedSchema,
  logoUploadResponseSchema,
  studioProfileResponseSchema,
  type LogoUploadRequest,
  type StudioProfile,
  type UpdateStudioProfileRequest,
} from '@shotroom/shared';
import { RequestError, call } from '../shares/api';

export async function fetchProfile(signal?: AbortSignal): Promise<StudioProfile> {
  const response = await call('/studio/profile', { signal });
  return studioProfileResponseSchema.parse(await response.json()).profile;
}

/** The accent was refused: white text on it would be too hard to read. */
export class AccentRefusedError extends Error {
  constructor(
    message: string,
    readonly ratio: number,
  ) {
    super(message);
  }
}

export async function updateProfile(
  change: UpdateStudioProfileRequest,
  fetchApi: typeof fetch = fetch,
): Promise<StudioProfile> {
  const response = await fetchApi('/api/studio/profile', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(change),
  });
  if (response.ok) return studioProfileResponseSchema.parse(await response.json()).profile;
  const body: unknown = await response.json().catch(() => null);
  const refused = accentRefusedSchema.safeParse(body);
  if (response.status === 400 && refused.success) {
    throw new AccentRefusedError(refused.data.error, refused.data.ratio);
  }
  const message =
    body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Something went wrong. Try again.';
  throw new RequestError(message, response.status);
}

/**
 * Uploads a new logo straight to storage, then asks the API to make the small copy. The answer says
 * the logo is being processed; the screen asks again until it has a logo URL.
 */
export async function uploadLogo(
  file: File,
  fetchApi: typeof fetch = fetch,
): Promise<StudioProfile> {
  const request: LogoUploadRequest = {
    contentType: file.type as LogoUploadRequest['contentType'],
    bytes: file.size,
  };
  const ticket = logoUploadResponseSchema.parse(
    await (
      await call('/studio/logo', { method: 'POST', body: JSON.stringify(request) }, fetchApi)
    ).json(),
  );
  const put = await fetchApi(ticket.url, { method: 'PUT', headers: ticket.headers, body: file });
  if (!put.ok) throw new Error('The logo could not be uploaded. Try again.');
  const response = await call(
    '/studio/logo/finish',
    { method: 'POST', body: JSON.stringify({ key: ticket.key }) },
    fetchApi,
  );
  return studioProfileResponseSchema.parse(await response.json()).profile;
}
