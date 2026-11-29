import { createRemoteJWKSet, jwtVerify } from 'jose';
import { bearer, HttpError, secretMatches, type Ctx } from './http';

export type Identity = { subject: string; officerNumber?: string };
export interface Auth {
  mode: 'development' | 'oidc';
  authenticate(ctx: Ctx, audience: 'device' | 'console'): Promise<Identity | undefined>;
}

export function developmentAuth(deviceToken: string, consoleToken: string): Auth {
  return {
    mode: 'development',
    async authenticate(ctx, audience) {
      if (!secretMatches(bearer(ctx.req), audience === 'device' ? deviceToken : consoleToken)) {
        throw new HttpError(401, 'unauthorised', 'Development sign-in token missing or wrong.');
      }
      return undefined;
    },
  };
}

export function oidcAuth(config: {
  issuer: string; jwksUrl: string; deviceAudience: string; consoleAudience: string; officerClaim: string;
}): Auth {
  const jwks = createRemoteJWKSet(new URL(config.jwksUrl));
  return {
    mode: 'oidc',
    async authenticate(ctx, audience) {
      const token = bearer(ctx.req);
      if (!token) throw new HttpError(401, 'unauthorised', 'OIDC access token required.');
      try {
        const { payload } = await jwtVerify(token, jwks, {
          issuer: config.issuer,
          audience: audience === 'device' ? config.deviceAudience : config.consoleAudience,
          requiredClaims: ['sub', 'exp'],
        });
        const officer = payload[config.officerClaim];
        if (audience === 'device' && (typeof officer !== 'string' || !/^\d{1,12}$/.test(officer))) {
          throw new HttpError(403, 'officer_claim', 'The officer number claim is required.');
        }
        return { subject: payload.sub!, officerNumber: typeof officer === 'string' ? officer : undefined };
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(401, 'unauthorised', 'OIDC access token missing, invalid or expired.');
      }
    },
  };
}
