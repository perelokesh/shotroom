import {
  convertEnquiryRequestSchema,
  convertEnquiryResponseSchema,
  createEnquiryRequestSchema,
  enquiryListResponseSchema,
  enquiryResponseSchema,
  enquiryStatusRequestSchema,
  updateEnquiryRequestSchema,
  type EnquiryStatusRequest,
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

/** Moves the enquiry (New, Talking, Not booked with a reason). Booked comes from Confirm deal. */
export async function setEnquiryStatus(
  id: string,
  change: EnquiryStatusRequest,
  fetchApi?: typeof fetch,
): Promise<Enquiry> {
  const answer = await requestJson(
    enquiryResponseSchema,
    `/enquiries/${encodeURIComponent(id)}/status`,
    {
      method: 'POST',
      body: enquiryStatusRequestSchema.parse(change),
      fetchApi,
      fallback: 'The status could not be changed.',
    },
  );
  return answer.enquiry;
}

/**
 * Confirms the deal: the enquiry becomes BOOKED, with a client, a project and, when given, its first
 * event, team and instalment plan. `idempotencyKey` is made once per form, so a double click or a
 * retry books it once. A double booking is refused with a RequestError whose answer lists the
 * clashes (see doubleBookingOf); send it again with `acknowledgeClash: true` to book anyway.
 */
export async function convertEnquiry(
  id: string,
  input: ConvertEnquiryRequest = {},
  idempotencyKey?: string,
  fetchApi?: typeof fetch,
): Promise<ConvertEnquiryResponse> {
  return requestJson(convertEnquiryResponseSchema, `/enquiries/${encodeURIComponent(id)}/convert`, {
    method: 'POST',
    body: convertEnquiryRequestSchema.parse(input),
    headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
    fetchApi,
    fallback: 'The deal could not be confirmed.',
  });
}

/** One enquiry, for the Confirm deal page. */
export async function getEnquiry(
  id: string,
  signal?: AbortSignal,
  fetchApi?: typeof fetch,
): Promise<Enquiry> {
  const answer = await requestJson(enquiryResponseSchema, `/enquiries/${encodeURIComponent(id)}`, {
    signal,
    fetchApi,
    fallback: 'Could not load the enquiry.',
  });
  return answer.enquiry;
}
