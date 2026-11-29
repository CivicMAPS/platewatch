import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it } from 'vitest';
import { oidcAuth } from '../server/auth';
import type { Ctx } from '../server/http';

it('accepts a signed, current OIDC token for its own audience and binds the officer claim', async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const jwk = { ...await exportJWK(publicKey), kid: 'synthetic-test-key', alg: 'ES256' };
  const server = createServer((_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [jwk] })));
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  try {
    const issuer = 'https://identity.example.test';
    const jwksUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/jwks`;
    const auth = oidcAuth({ issuer, jwksUrl, deviceAudience: 'patrol', consoleAudience: 'dispatch', officerClaim: 'officer_number' });
    const token = (audience: string, expiry: string) => new SignJWT({ officer_number: '40001' })
      .setProtectedHeader({ alg: 'ES256', kid: jwk.kid })
      .setIssuer(issuer).setSubject('synthetic-officer').setAudience(audience).setExpirationTime(expiry).sign(privateKey);
    const context = (access: string) => ({
      req: { headers: { authorization: `Bearer ${access}` } } as IncomingMessage,
    }) as Ctx;
    const patrol = context(await token('patrol', '5m'));
    await expect(auth.authenticate(patrol, 'device')).resolves.toEqual({ subject: 'synthetic-officer', officerNumber: '40001' });
    await expect(auth.authenticate(patrol, 'console')).rejects.toMatchObject({ status: 401 });
    const expired = new SignJWT({ officer_number: '40001' }).setProtectedHeader({ alg: 'ES256', kid: jwk.kid })
      .setIssuer(issuer).setSubject('synthetic-officer').setAudience('patrol').setExpirationTime(1);
    await expect(auth.authenticate(context(await expired.sign(privateKey)), 'device')).rejects.toMatchObject({ status: 401 });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
