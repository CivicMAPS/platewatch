/**
 * Lets Node run the app's TypeScript modules in offline scripts. `src/lib` imports its siblings
 * without an extension (`./segmentPosition`), as Vite and tsc expect; Node needs `.ts`. This hook
 * adds it for relative imports that don't resolve as written. Use with type stripping:
 *
 *   node --experimental-strip-types --no-warnings --import ./scripts/ts-resolve.mjs scripts/x.ts
 */
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    // `src/lib` imports JSON data as Vite does (no `with { type: 'json' }`); Node needs the attribute.
    const json = (r) => (r.url.endsWith('.json') && !context.importAttributes?.type ? { ...r, importAttributes: { ...context.importAttributes, type: 'json' } } : r);
    try {
      return json(next(specifier, context));
    } catch (error) {
      if (/^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) return json(next(`${specifier}.ts`, context));
      throw error;
    }
  },
});
