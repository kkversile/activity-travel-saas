# Portal sign-in and device sessions

Vendor and travel agent sign-in defaults to a remembered device. A remembered session renews on authenticated use for up to 90 days between renewals and at most 365 days from login. Unchecked devices and platform staff get a session cookie and an eight-hour server limit. Browsers that restore a previous session may restore session cookies. Sign out on shared computers. Support previews remain read-only, expire independently and never refresh as the administrator.

The browser stores the access token in memory for up to 15 minutes. A non-secret session id synchronizes tabs. The only tab-scoped token is the existing temporary support preview. The browser sends the refresh cookie only on credential exchanges, refresh and logout. Production requires HTTPS, an explicit portal origin in VENDOR_PORTAL_URL or CORS_ORIGINS, and a stable JWT_SECRET across replicas. API clients without the portal header retain the existing eight-hour bearer contract and receive no refresh cookie.

Refresh uses POST, an allowed Origin, custom headers and an HttpOnly, Secure, SameSite=Strict host cookie. The database stores a token digest, generation and expiry. Row locking serializes rotations. A retry of the immediately preceding generation within 15 seconds gets the same result. Reuse outside that window revokes that device. A network failure preserves the browser login marker. Offline sign-out clears local access right away and queues server revocation until reconnection.

## Deployment

Run Prisma migrate deploy before switching the API. The portal session migration includes a PostgreSQL trigger to revoke sessions on credential resets, account deactivation or account transfer. Schema push alone does not install that trigger. Old access tokens lack a session id, so users must reload and sign in once after upgrading. Rollback can leave the added session table in place.

## Verification

Run the frontend browserSession and SessionDialogs tests and the backend auth suite. To exercise the real HTTP controllers and database, use a disposable PostgreSQL database named portalcheck on 127.0.0.1 with the current schema and migration applied. In the backend, build the app and run node scripts/test-portal-sessions.cjs with NODE_ENV set to test, a test JWT_SECRET, DATABASE_URL, and VENDOR_PORTAL_URL set to http://localhost:3007. The test creates disposable identities and checks revocation, rotation, replay, multi-device isolation, reauthentication and staff MFA. It refuses nonlocal databases.
