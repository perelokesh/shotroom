// Shared by the verify scripts: signs up a throwaway user the way the web app does and keeps its cookie.
import { randomBytes } from 'node:crypto';

export interface Client {
  email: string;
  /** Like fetch, for paths on the API (for example "/images"). Sends the cookie and the web app's origin. */
  call: (path: string, init?: RequestInit) => Promise<Response>;
}

/** Signs up a new user (with a random email and password) and returns a client that is signed in as them. */
export async function signUp(api: string, origin: string, label: string): Promise<Client> {
  const email = `${label}-${randomBytes(4).toString('hex')}@example.test`;
  const password = randomBytes(12).toString('base64url');
  const response = await fetch(`${api}/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ name: label, email, password }),
  });
  if (!response.ok) throw new Error(`sign-up failed: ${response.status} ${await response.text()}`);
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ');
  return {
    email,
    call: (path, init = {}) => {
      const headers = new Headers(init.headers);
      headers.set('cookie', cookie);
      headers.set('origin', origin);
      if (init.body !== undefined && !headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
      return fetch(`${api}${path}`, { ...init, headers });
    },
  };
}

/** Signs up and creates a studio, so the client is ready to upload. */
export async function signUpWithStudio(
  api: string,
  origin: string,
  label: string,
): Promise<Client> {
  const client = await signUp(api, origin, label);
  const response = await client.call('/studio', {
    method: 'POST',
    body: JSON.stringify({ name: `${label} studio` }),
  });
  if (response.status !== 201) {
    throw new Error(`creating the studio failed: ${response.status} ${await response.text()}`);
  }
  return client;
}

/**
 * Makes a project for the studio the way the web app does (an enquiry, converted) and returns its id.
 * Every photo belongs to a project, so scripts make one before they upload.
 */
export async function makeProject(
  client: Pick<Client, 'call'>,
  name = 'Verify project',
): Promise<string> {
  const enquiry = await client.call('/enquiries', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  if (enquiry.status !== 201) {
    throw new Error(`logging the enquiry failed: ${enquiry.status} ${await enquiry.text()}`);
  }
  const { enquiry: made } = (await enquiry.json()) as { enquiry: { id: string } };
  const converted = await client.call(`/enquiries/${made.id}/convert`, {
    method: 'POST',
    body: JSON.stringify({ projectName: name }),
  });
  if (converted.status !== 201) {
    throw new Error(`making the project failed: ${converted.status} ${await converted.text()}`);
  }
  return ((await converted.json()) as { project: { id: string } }).project.id;
}
