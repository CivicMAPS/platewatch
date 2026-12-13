/**
 * WS4 S1a: the front router (docs/plans/WS4-S1-plan.md §2). One PlateWatch app per context; a
 * request reaches exactly one of them and nothing else.
 *
 * S1a has no sessions or grants yet, so every request reaches the legacy context (today's council
 * branch, the one 1.6.0 handsets and the console use: D25, D31). A request that names any other
 * context in `X-CivicMAPS-Context` is refused; S1b admits it when the session's account holds a
 * grant for that context.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

export type RequestHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;

export interface FrontContext {
  id: string;
  legacy: boolean;
  handler: RequestHandler;
}

export const CONTEXT_HEADER = 'x-civicmaps-context';

function refuse(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ error }));
}

export function createFront(contexts: readonly FrontContext[]): RequestHandler {
  const legacy = contexts.find((c) => c.legacy);
  return (req, res) => {
    const raw = req.headers[CONTEXT_HEADER];
    const named = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
    // Only the legacy context is reachable until grants arrive (S1b).
    if (named && named !== legacy?.id) return refuse(res, 403, 'This context is not available to you.');
    if (!legacy) return refuse(res, 503, 'No context is open.');
    return legacy.handler(req, res);
  };
}
