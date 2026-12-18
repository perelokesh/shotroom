// Booking a project in one transaction: the client (found by email, or new), the project, its first
// event and team, and its instalment plan. Confirm deal (an enquiry) and New project (from Clients)
// both book this way. Everything is checked before the first write, so a refusal saves nothing.
import {
  defaultProjectNameOf,
  planTotal,
  type DealConfirmation,
  type EventClash,
  type NewProjectBooking,
} from '@shotroom/shared';
import { recordActivity, type Tx } from './activity';
import { fromDay, madeBy, type Actor } from './crm-common';
import { assignmentRows, canAssign, findClashes } from './events';
import { refreshRetention } from './retention';

export type BookingRefusal =
  /** A photographer of the first event is not on the studio's team. */
  | { kind: 'unknown-photographer' }
  /** Someone on the first event is on another event those days, and it was not acknowledged. */
  | { kind: 'double-booked'; clashes: EventClash[] }
  /** The instalments do not add up to the total. */
  | { kind: 'plan-mismatch'; totalPaise: number; planPaise: number }
  /** `clientId` is not a client of the studio. */
  | { kind: 'missing-client' };

export type Booking = (DealConfirmation | NewProjectBooking) & { clientId?: string };

/** The checks before any write. Null: all fine. The clashes come back to record an accepted one. */
export async function checkBooking(
  tx: Tx,
  companyId: string,
  booking: Booking,
): Promise<{ refusal: BookingRefusal } | { refusal: null; clashes: EventClash[] }> {
  const totalPaise = booking.project?.totalPaise ?? 0;
  const planPaise = planTotal(booking.instalments ?? []);
  if (planPaise !== totalPaise) {
    return { refusal: { kind: 'plan-mismatch', totalPaise, planPaise } };
  }
  const team = booking.team ?? [];
  if (!(await canAssign(tx, companyId, team))) {
    return { refusal: { kind: 'unknown-photographer' } };
  }
  const clashes = booking.firstEvent
    ? await findClashes(
        tx,
        companyId,
        {
          dateFrom: booking.firstEvent.dateFrom ?? null,
          dateTo: booking.firstEvent.dateTo ?? null,
        },
        team.map((item) => item.photographerId),
      )
    : [];
  if (clashes.length > 0 && !booking.acknowledgeClash) {
    return { refusal: { kind: 'double-booked', clashes } };
  }
  if (booking.clientId) {
    const client = await tx.client.findFirst({
      where: { id: booking.clientId, companyId, deletedAt: null },
      select: { id: true },
    });
    if (!client) return { refusal: { kind: 'missing-client' } };
  }
  return { refusal: null, clashes };
}

/**
 * Writes a checked booking (checkBooking first, in the same transaction). `enquiry` is what the
 * enquiry gives when it is a Confirm deal: its id, and the defaults for the client and project.
 */
export async function writeBooking(
  tx: Tx,
  companyId: string,
  booking: Booking,
  clashes: EventClash[],
  actor: Actor,
  enquiry: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    eventType: string | null;
    eventDate: Date | null;
  } | null,
): Promise<{ projectId: string }> {
  const who = { userId: actor.userId };
  const client = booking.clientId
    ? await tx.client.findFirstOrThrow({
        where: { id: booking.clientId, companyId, deletedAt: null },
        select: { id: true, name: true },
      })
    : await findOrMakeClient(tx, companyId, booking.client ?? enquiry!, actor.memberId);

  const firstEvent = booking.firstEvent;
  const weddingDate =
    booking.project?.weddingDate !== undefined
      ? fromDay(booking.project.weddingDate)
      : firstEvent?.dateFrom
        ? fromDay(firstEvent.dateFrom)
        : (enquiry?.eventDate ?? null);
  const project = await tx.project.create({
    data: {
      companyId,
      clientId: client.id,
      enquiryId: enquiry?.id ?? null,
      name: booking.project?.name ?? (enquiry ? defaultProjectNameOf(enquiry) : client.name),
      weddingDate,
      totalPaise: booking.project?.totalPaise ?? 0,
      deliveryDueDate: fromDay(booking.project?.deliveryDueDate) ?? null,
      ...madeBy(actor.memberId),
    },
    select: { id: true, name: true },
  });

  await recordActivity(
    tx,
    enquiry
      ? {
          kind: 'deal.confirmed',
          companyId,
          projectId: project.id,
          actor: who,
          payload: { enquiryId: enquiry.id, clientName: client.name },
        }
      : {
          kind: 'project.created',
          companyId,
          projectId: project.id,
          actor: who,
          payload: { clientName: client.name },
        },
  );

  if (firstEvent) {
    const team = booking.team ?? [];
    const event = await tx.event.create({
      data: {
        name: firstEvent.name,
        dateFrom: fromDay(firstEvent.dateFrom),
        dateTo: fromDay(firstEvent.dateTo),
        startTime: firstEvent.startTime ?? null,
        venue: firstEvent.venue ?? null,
        notes: firstEvent.notes ?? null,
        companyId,
        projectId: project.id,
        ...madeBy(actor.memberId),
        photographers: { create: assignmentRows(companyId, team) },
      },
      select: { id: true, name: true },
    });
    await recordActivity(tx, {
      kind: 'event.added',
      companyId,
      projectId: project.id,
      eventId: event.id,
      actor: who,
      payload: { name: event.name },
    });
    if (clashes.length > 0) {
      await recordActivity(tx, {
        kind: 'clash.accepted',
        companyId,
        projectId: project.id,
        eventId: event.id,
        actor: who,
        payload: {
          eventName: event.name,
          people: [...new Set(clashes.map((clash) => clash.photographer.name))],
        },
      });
    }
    await refreshRetention(tx, companyId, project.id);
  }

  const plan = booking.instalments ?? [];
  if (plan.length > 0) {
    await tx.instalment.createMany({
      data: plan.map((item) => ({
        companyId,
        projectId: project.id,
        number: item.number,
        dueDate: fromDay(item.dueDate)!,
        amountPaise: item.amountPaise,
        ...madeBy(actor.memberId),
      })),
    });
    await recordActivity(tx, {
      kind: 'instalments.set',
      companyId,
      projectId: project.id,
      actor: who,
      payload: { count: plan.length, totalPaise: planTotal(plan) },
    });
  }
  return { projectId: project.id };
}

/** The same email in one studio is the same client (stored in lower case), reused as it is. */
async function findOrMakeClient(
  tx: Tx,
  companyId: string,
  details: { name: string; email?: string | null; phone?: string | null },
  memberId: string,
): Promise<{ id: string; name: string }> {
  const contact = { name: details.name, phone: details.phone ?? null };
  if (!details.email) {
    return tx.client.create({
      data: { companyId, ...contact, ...madeBy(memberId) },
      select: { id: true, name: true },
    });
  }
  // A deleted client with that email comes back: the email is theirs.
  return tx.client.upsert({
    where: { companyId_email: { companyId, email: details.email } },
    create: { companyId, ...contact, email: details.email, ...madeBy(memberId) },
    update: { deletedAt: null },
    select: { id: true, name: true },
  });
}
