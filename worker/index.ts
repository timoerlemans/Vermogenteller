import { api, failure } from './api.ts';
import type { Env } from './types/env.ts';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      try { return await api(request, env); }
      catch (error) {
        console.error(error);
        return failure(500, 'Er ging iets mis op de server. Probeer het later opnieuw.');
      }
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
