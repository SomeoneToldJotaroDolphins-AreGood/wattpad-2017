import { serve } from '@hono/node-server';
import { app } from './app.js';

const port = Number.parseInt(process.env.PORT ?? '3001', 10) || 3001;

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    // Log port only; never log secrets or cookies.
    console.log(`Wattpad 2017 Relay listening on http://0.0.0.0:${info.port}`);
  },
);
