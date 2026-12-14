import { ulid } from "ulid";
import { billPaid } from "@rally/contracts";
import { AppError, publish } from "@rally/service-kit";
import { withTransaction, type DbPool } from "@rally/service-kit/db";

/**
 * Pays (part of) a vendor bill (FR-7.5). In one transaction it saves the payment, lowers the balance and
 * tells the money service, which records it as the event's expense, so the profit and loss always match.
 */
export async function payBill(
  pool: DbPool,
  p: { tenantId: string; billId: string; amountMinor: number; method: string; paidOn: string; paidBy: string },
): Promise<string> {
  return withTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{
      amount_minor: string;
      paid_minor: string;
      currency: string;
      event_id: string;
      vendor_name: string;
      what: string;
      reference: string | null;
    }>(
      `SELECT b.amount_minor, b.paid_minor, b.currency, k.event_id, v.name AS vendor_name, k.service AS what, b.reference
       FROM vendor_bills b JOIN vendor_bookings k ON k.id = b.booking_id JOIN vendors v ON v.id = k.vendor_id
       WHERE b.tenant_id = $1 AND b.id = $2 FOR UPDATE OF b`,
      [p.tenantId, p.billId],
    );
    const b = rows[0];
    if (!b) throw new AppError("not-found", "No such bill");
    const balance = Number(b.amount_minor) - Number(b.paid_minor);
    if (balance <= 0) throw new AppError("conflict", "This bill is already paid");
    if (p.amountMinor > balance) throw new AppError("conflict", "That's more than what is still owed on this bill");
    const id = ulid();
    await tx.query(
      `INSERT INTO bill_payments (id, tenant_id, bill_id, amount_minor, method, paid_on, paid_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, p.tenantId, p.billId, p.amountMinor, p.method, p.paidOn, p.paidBy],
    );
    await tx.query("UPDATE vendor_bills SET paid_minor = paid_minor + $3 WHERE tenant_id = $1 AND id = $2", [
      p.tenantId,
      p.billId,
      p.amountMinor,
    ]);
    await publish(
      tx,
      billPaid,
      {
        billId: p.billId,
        paymentId: id,
        eventId: b.event_id,
        vendorName: b.vendor_name,
        description: `${b.what}${b.reference ? ` (bill ${b.reference})` : ""}`.slice(0, 200),
        amount: { amountMinor: p.amountMinor, currency: b.currency.trim() },
        method: p.method,
        paidOn: p.paidOn,
        paidBy: p.paidBy,
      },
      { tenantId: p.tenantId, actorId: p.paidBy },
    );
    return id;
  });
}
