/**
 * WS4 (owner approved 22/12/2026): the console dashboard's own data, for what the summary and
 * alerts routes lack. Every query runs in the console's context, so only this branch's officers
 * and records are read; "today" is the council's day.
 *
 * An officer's position is the last one in their own records (a scan, a hot-list hit or a Code 1
 * fix) since they signed on. It is not a live location: this never reads the consent-gated sharing
 * and pulse feed (D11, D12, D47). Officers are by number only (owner, 21/12/2026).
 */
import type { Db } from './db';
import type { Ctx, Router } from './http';
import { councilDay } from './safety';

/** Most sightings sent to the map at once; `total` says when there are more. */
export const MAP_SIGHTINGS = 5000;
/** A record dated later than this ahead of the server is a wrong handset clock, not the last position. */
const CLOCK_SLACK_MS = 5 * 60_000;

export interface DashboardHelpers {
  staffAuth: (c: Ctx) => Promise<unknown>;
  /** Notices of unknown class are classed first, as the summary and posting queue do (R07). */
  classLegacy: () => Promise<unknown>;
  modeClass: () => string;
  timeZone: string;
  now: () => number;
}

/** The council day starting at the date parameter `day`, in the zone parameter `tz`, for a column. */
export const inDaySql = (col: string, day: string, tz: string) =>
  `${col} >= (${day}::date::timestamp at time zone ${tz}) and ${col} < ((${day}::date + 1)::timestamp at time zone ${tz})`;

/** Official warnings recorded on a day's scans (owner 15/12/2026: kept on the scan, not a notice). */
export async function warningsOn(db: Pick<Db, 'query'>, day: string, timeZone: string): Promise<number> {
  return (await db.query<{ n: number }>(`select count(*)::int n from scans where ${inDaySql('captured_at', '$1', '$2')} and coalesce(data->'warning'->>'offenceCode', '') <> ''`, [day, timeZone])).rows[0]!.n;
}

type OfficerRow = { officer_number: string; code: 'code2' | 'code26'; patrol_area: unknown; lat: number | null; lng: number | null; accuracy_m: number | null; at: Date | null };

export function registerDashboard(r: Router, db: Db, h: DashboardHelpers): void {
  const today = () => councilDay(h.now(), h.timeZone);

  r.on('GET', '/api/console/dashboard', async (c) => {
    await h.staffAuth(c);
    await h.classLegacy();
    const day = today();
    const latest = new Date(h.now() + CLOCK_SLACK_MS);
    const [officers, counts, warnings, centre, hits] = await Promise.all([
      db.query<OfficerRow>(
        `select s.officer_number, s.patrol_area, case when d.availability = 'unavailable' then 'code26' else 'code2' end as code, p.lat, p.lng, p.accuracy_m, p.at
           from staff s join duty_sessions d on d.staff_id = s.id and d.status = 'on'
           left join lateral (
             select * from (
               (select lat, lng, accuracy_m, captured_at as at from scans
                 where officer_number = s.officer_number and captured_at between d.signed_on_at and $1 and lat is not null and lng is not null order by captured_at desc limit 1)
               union all
               (select lat, lng, accuracy_m, at from hot_hits
                 where officer_number = s.officer_number and at between d.signed_on_at and $1 and lat is not null and lng is not null order by at desc limit 1)
               union all
               (select l.lat, l.lng, l.accuracy_m, l.at from alert_locations l join alerts a on a.id = l.alert_id
                 where a.officer_number = s.officer_number and l.at between d.signed_on_at and $1 order by l.at desc limit 1)
             ) x order by at desc limit 1
           ) p on true
          where s.active and s.officer_number is not null order by s.officer_number`,
        [latest],
      ),
      db.query<{ k: string; n: number }>(
        `select 'sightings' k, count(*)::int n from scans where ${inDaySql('captured_at', '$1', '$2')}
         union all select 'infringements', count(*)::int from infringements where case_class = $3 and ${inDaySql('issued_at', '$1', '$2')}
         union all select 'toPost', count(*)::int from infringements where service->>'method' = 'post' and posted_at is null and status in ('issued', 'void_requested') and case_class = $3
         union all select 'openReviews', count(*)::int from review_requests where status = 'submitted'`,
        [day, h.timeZone, h.modeClass()],
      ),
      warningsOn(db, day, h.timeZone),
      // Where the map opens when nothing is on it: the branch's latest located scan, whatever the day.
      db.query<{ lat: number; lng: number }>('select lat, lng from scans where captured_at <= $1 and lat is not null and lng is not null order by captured_at desc limit 1', [latest]),
      // The whole day's hits: /api/console/hits is a history that stops at 200.
      db.query<{ id: string; plate: string; officer_number: string; at: Date; lat: number | null; lng: number | null; response: string | null; list_name: string | null }>(
        `select id, plate, officer_number, at, lat, lng, response, entry->>'listName' as list_name from hot_hits where ${inDaySql('at', '$1', '$2')} order by at desc, id desc`, [day, h.timeZone]),
    ]);
    return {
      day,
      officers: officers.rows.map((o) => ({
        officerNumber: o.officer_number, code: o.code, patrolArea: o.patrol_area ?? null,
        position: o.at && o.lat !== null && o.lng !== null ? { lat: o.lat, lng: o.lng, accuracyM: o.accuracy_m, at: o.at.getTime() } : null,
      })),
      counts: { onDuty: officers.rows.length, ...Object.fromEntries(counts.rows.map((x) => [x.k, x.n])), warnings },
      centre: centre.rows[0] ?? null,
      hits: hits.rows.map((x) => ({
        id: x.id, plate: x.plate, officerNumber: x.officer_number, at: x.at.getTime(), response: x.response, listName: x.list_name ?? '',
        location: x.lat === null || x.lng === null ? null : { lat: x.lat, lng: x.lng },
      })),
    };
  });

  /** Today's located sightings, for the map's switch: only what a dot needs. */
  r.on('GET', '/api/console/dashboard/sightings', async (c) => {
    await h.staffAuth(c);
    const where = `${inDaySql('captured_at', '$1', '$2')} and lat is not null and lng is not null`;
    const params = [today(), h.timeZone];
    const [rows, total] = await Promise.all([
      db.query<{ id: string; plate: string; captured_at: Date; lat: number; lng: number }>(`select id, plate, captured_at, lat, lng from scans where ${where} order by captured_at desc, id desc limit ${MAP_SIGHTINGS}`, params),
      db.query<{ n: number }>(`select count(*)::int n from scans where ${where}`, params),
    ]);
    return { sightings: rows.rows.map((s) => ({ id: s.id, plate: s.plate, at: s.captured_at.getTime(), lat: s.lat, lng: s.lng })), total: total.rows[0]!.n };
  });
}
