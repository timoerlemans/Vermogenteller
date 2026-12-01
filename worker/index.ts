import { api, type ApiEnv } from './api.ts';

type Env = ApiEnv & { DB: D1Database; ASSETS: Fetcher };

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      try { return await api(request, env); }
      catch (error) {
        console.error(error);
        return Response.json({ error: 'Er ging iets mis op de server. Probeer het later opnieuw.' }, { status: 500 });
      }
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
