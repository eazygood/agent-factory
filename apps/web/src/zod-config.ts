import { z } from 'zod';

// zod probes for eval support with `new Function`, which a CSP without 'unsafe-eval' reports
// on every page load. Must be imported before any module that builds a schema.
z.config({ jitless: true });
