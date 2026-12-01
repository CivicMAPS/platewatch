/**
 * Known-vehicle tags shared across handsets (WS3 4.3, owner decision OQ32-3, 29/11/2026). A tag
 * made on one handset syncs to the backend; CommandMAPS lists tagged vehicles, and a supervisor
 * removes a tag with a reason (audited). Removals reach every handset at its next sync.
 */
export const TAG_REMOVAL_REASONS = {
  permit_invalid: 'Permit no longer valid',
  vehicle_sold: 'Vehicle sold / plate transferred',
  tagged_in_error: 'Tagged in error',
  other: 'Other',
} as const;
export type ConsoleRemovalReason = keyof typeof TAG_REMOVAL_REASONS;

/** Removals made on a handset: not confirmed at a vehicle check, or (development) in Settings. */
export type DeviceRemovalReason = 'not_confirmed' | 'removed_on_device';
export type TagRemovalReason = ConsoleRemovalReason | DeviceRemovalReason;

export const DEVICE_REMOVAL_LABEL: Record<DeviceRemovalReason, string> = {
  not_confirmed: 'Not confirmed at a vehicle check',
  removed_on_device: 'Removed on the handset (development)',
};

/** A removal pulled from the backend applies only to a tag made before it (a later re-tag stays). */
export function removalApplies(flag: { createdAt: number } | undefined, removedAt: number): boolean {
  return !!flag && flag.createdAt <= removedAt;
}
