import { startFakeNeonAuth } from './fake-neon-auth.js';

await startFakeNeonAuth(Number(process.env.FAKE_AUTH_PORT ?? 4010));
