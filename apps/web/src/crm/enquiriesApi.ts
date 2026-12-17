import {
  convertEnquiryRequestSchema,
  convertEnquiryResponseSchema,
  createEnquiryRequestSchema,
  enquiryListResponseSchema,
  enquiryResponseSchema,
  updateEnquiryRequestSchema,
  type ConvertEnquiryRequest,
  type ConvertEnquiryResponse,
  type CreateEnquiryRequest,
  type Enquiry,
  type EnquiryListResponse,
  type EnquiryStatus,
  type UpdateEnquiryRequest,
} from '@shotroom/shared';
import { call } from '../shares/api';

/** One page of enquiries, newest first, optionally of one status. */
export async function listEnquiries(
  options: { status?: EnquiryStatus | null; cursor?: string | null; signal?: AbortSignal } = {},
  fetchApi?: typeof fetch,
): Promise<EnquiryListResponse> {
  const query = new URLSearchParams();
  if (options.status) query.set('status', options.status);
  if (options.cursor) query.set('cursor', options.cursor);
  const suffix = query.size > 0 ? `?${query}` : '';
  const response = await call(`/enquiries${suffix}`, { signal: options.signal }, fetchApi);
  return enquiryListResponseSchema.parse(await response.json());
}

/** Logs an enquiry the studio took by phone, message or in person. */
export async function createEnquiry(
  input: CreateEnquiryRequest,
  fetchApi?: typeof fetch,
): Promise<Enquiry> {
  const body = createEnquiryRequestSchema.parse(input);
  const response = await call(
    '/enquiries',
    { method: 'POST', body: JSON.stringify(body) },
    fetchApi,
  );
  return enquiryResponseSchema.parse(await response.json()).enquiry;
}

export async function updateEnquiry(
  id: string,
  change: UpdateEnquiryRequest,
  fetchApi?: typeof fetch,
): Promise<Enquiry> {
  const body = updateEnquiryRequestSchema.parse(change);
  const response = await call(
    `/enquiries/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(body) },
    fetchApi,
  );
  return enquiryResponseSchema.parse(await response.json()).enquiry;
}

/** Confirms the deal: the enquiry becomes BOOKED, with a client and a project. */
export async function convertEnquiry(
  id: string,
  input: ConvertEnquiryRequest = {},
  fetchApi?: typeof fetch,
): Promise<ConvertEnquiryResponse> {
  const body = convertEnquiryRequestSchema.parse(input);
  const response = await call(
    `/enquiries/${encodeURIComponent(id)}/convert`,
    { method: 'POST', body: JSON.stringify(body) },
    fetchApi,
  );
  return convertEnquiryResponseSchema.parse(await response.json());
}
