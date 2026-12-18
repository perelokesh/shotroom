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
import { requestJson } from '../api/http';

/** One page of enquiries, newest first, optionally of one status. */
export async function listEnquiries(
  options: { status?: EnquiryStatus | null; cursor?: string | null; signal?: AbortSignal } = {},
  fetchApi?: typeof fetch,
): Promise<EnquiryListResponse> {
  const query = new URLSearchParams();
  if (options.status) query.set('status', options.status);
  if (options.cursor) query.set('cursor', options.cursor);
  const suffix = query.size > 0 ? `?${query}` : '';
  return requestJson(enquiryListResponseSchema, `/enquiries${suffix}`, {
    signal: options.signal,
    fetchApi,
    fallback: 'Could not load the enquiries.',
  });
}

/** Logs an enquiry the studio took by phone, message or in person. */
export async function createEnquiry(
  input: CreateEnquiryRequest,
  fetchApi?: typeof fetch,
): Promise<Enquiry> {
  const answer = await requestJson(enquiryResponseSchema, '/enquiries', {
    method: 'POST',
    body: createEnquiryRequestSchema.parse(input),
    fetchApi,
    fallback: 'The enquiry could not be saved.',
  });
  return answer.enquiry;
}

export async function updateEnquiry(
  id: string,
  change: UpdateEnquiryRequest,
  fetchApi?: typeof fetch,
): Promise<Enquiry> {
  const answer = await requestJson(enquiryResponseSchema, `/enquiries/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: updateEnquiryRequestSchema.parse(change),
    fetchApi,
    fallback: 'The enquiry could not be changed.',
  });
  return answer.enquiry;
}

/**
 * Confirms the deal: the enquiry becomes BOOKED, with a client, a project and, when given, its first
 * event and team. A double booking is refused with a RequestError whose answer lists the clashes
 * (see doubleBookingOf); send it again with `allowDoubleBooking: true` to book anyway.
 */
export async function convertEnquiry(
  id: string,
  input: ConvertEnquiryRequest = {},
  fetchApi?: typeof fetch,
): Promise<ConvertEnquiryResponse> {
  return requestJson(convertEnquiryResponseSchema, `/enquiries/${encodeURIComponent(id)}/convert`, {
    method: 'POST',
    body: convertEnquiryRequestSchema.parse(input),
    fetchApi,
    fallback: 'The deal could not be confirmed.',
  });
}
