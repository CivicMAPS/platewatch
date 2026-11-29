import type { PaymentSession } from '../src/lib/types';
import type { Db } from './db';

export interface PaymentProvider {
  history(plateKey: string, at: number): Promise<PaymentSession[]>;
}

/** Development records only. Live providers can implement the same history contract. */
export function testPaymentProvider(db: Db): PaymentProvider {
  return {
    async history(plate, at) {
      const { rows } = await db.query<{
        source: PaymentSession['source']; source_ref: string; paid_from: Date; paid_to: Date;
        parking_area_id: string | null; segment_id: string | null; side: PaymentSession['side'];
      }>(
        `select source, source_ref, paid_from, paid_to, parking_area_id, segment_id, side from paid_sessions
         where plate_key = $1 and paid_from <= $2 and paid_to >= $3
         order by paid_to desc, paid_from desc, id desc`,
        [plate, new Date(at), new Date(at - 86_400_000)],
      );
      return rows.map((row) => ({
        source: row.source, sourceRef: row.source_ref, paidFrom: row.paid_from.getTime(), paidTo: row.paid_to.getTime(),
        parkingAreaId: row.parking_area_id ?? undefined, segmentId: row.segment_id ?? undefined, side: row.side ?? undefined,
      }));
    },
  };
}
