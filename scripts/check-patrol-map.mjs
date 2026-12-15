/** Both layouts use the default production build and a local, ephemeral port. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
try {
  const { port } = server.httpServer.address();
  for (const args of [[], ['--landscape']]) {
    const { stdout } = await promisify(execFile)(process.execPath,
      ['scripts/patrol-map-smoke.mjs', `http://127.0.0.1:${port}/#/map`, ...args]);
    console.log(args.length ? 'Landscape' : 'Portrait', stdout.trim());
  }
} finally {
  await server.close();
}
