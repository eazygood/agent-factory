import helmet from '@fastify/helmet';
import fp from 'fastify-plugin';

// The API answers JSON only, so nothing inline or cross-origin is allowed.
// Two directives depart from helmet's defaults, both because the API is served over plain http
// and TLS ends elsewhere: no HSTS, and no upgrade-insecure-requests.
export const securityHeadersPlugin = fp(async (app) => {
  await app.register(helmet, {
    strictTransportSecurity: false,
    frameguard: { action: 'deny' },
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  });
});
