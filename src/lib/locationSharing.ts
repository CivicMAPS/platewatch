/** S4 development contract. No requests are sent by declaring these paths. */
const segment = (value: string) => {
  if (!value.trim() || value === '.' || value === '..') throw new Error('Invalid location identifier');
  return encodeURIComponent(value);
};
export const locationPaths = {
  peers: '/api/duty/peers',
  own: '/api/duty/me/location',
  visibility: '/api/duty/me/share-location',
  positions: '/api/duty/live-positions',
  named: '/api/duty/peer-share',
  requests: '/api/duty/me/location-share-requests',
  request: (staffId: string) => `/api/duty/officers/${segment(staffId)}/location-share-requests`,
  consent: (id: string) => `/api/location-share-requests/${segment(id)}/consent`,
  point: (id: string) => `/api/location-share-requests/${segment(id)}/point`,
} as const;

interface AuthorisedShare {
  /** Already authorised for this map visit. Abort on sign-off, context change or lost access. */
  duty: AbortSignal;
  /** The transport must honour cancellation and must never queue an offline position. */
  publish: (signal: AbortSignal) => Promise<void>;
  /** A separate, idempotent stop for this grant only. No coordinates. */
  revoke: () => Promise<void>;
  onFailure: (error: unknown) => void;
}

/** Ordinary sharing only. Emergency alerts have their own independent lifecycle. */
export class MapSharing {
  private active?: AbortController;
  private closed = false;

  constructor(private readonly page: Pick<Document, 'visibilityState'>) {}

  /** Only called after explicit consent. Never start or resume from a visibility event. */
  start(share: AuthorisedShare) {
    if (this.closed || this.active || share.duty.aborted || this.page.visibilityState !== 'visible') {
      throw new Error('A visible map and an active duty session are required');
    }
    const controller = new AbortController();
    this.active = controller;
    let sending = false;
    const stop = () => controller.abort();
    const send = async () => {
      if (controller.signal.aborted) return;
      if (share.duty.aborted || this.page.visibilityState !== 'visible') return stop();
      if (sending) return;
      sending = true;
      try {
        await share.publish(controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) {
          stop();
          share.onFailure(error);
        }
      } finally {
        sending = false;
      }
    };
    const timer = setInterval(() => void send(), 20_000);
    controller.signal.addEventListener('abort', () => {
      this.active = undefined;
      clearInterval(timer);
      share.duty.removeEventListener('abort', stop);
      void share.revoke().catch(share.onFailure);
    }, { once: true });
    share.duty.addEventListener('abort', stop, { once: true });
    void send();
  }

  readonly stop = () => { this.active?.abort(); };
  visibilityChanged() { if (this.page.visibilityState !== 'visible') this.stop(); }
  close() { this.closed = true; this.stop(); }
}
