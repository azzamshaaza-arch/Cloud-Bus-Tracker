# API and browser test plan

Run `cd backend && npm test`. Tests send real HTTP requests through Express using Supertest and replace only DynamoDB's send boundary with a command-level fake. This covers request parsing, controllers, services, middleware and password crypto, but does not validate DynamoDB expression syntax or deployment integration. DOM tests exercise the shipped browser scripts with jsdom; they do not verify rendered layout or live OSM tiles.

Backend coverage: registration, duplicate email, password validation, generic login errors, hashed sessions, logout, expiry, live database roles, all seven protected writes, JSON/media/size limits, headers, CORS, 404/500 handling, route uniqueness, sanitization, search, route/stop CRUD, ordered references, inactive filtering, malformed IDs, injection-like input, and login limits despite forged forwarding headers. Date/time helpers cover impossible dates and times.

## Floci acceptance

1. Start Floci, bootstrap tables and seed an admin. Run the local backend and serve frontend on port 8080.
2. Register a student, log in, reload and verify the session persists only in that browser tab. Log out and verify the old token gives 401.
3. Log in as admin. Create two stops and a route. Edit names and coordinates. Assign stops, reorder them, save and open the route detail. Verify labels, ordering, OSM attribution and connecting line.
4. Search by part of a route name, including uppercase and an unmatched query. Confirm empty and API-unavailable messages.
5. Deactivate a stop and confirm it vanishes from lists and route detail. Deactivate a route and confirm it disappears from search and returns 404 for public detail.
6. Run the Postman collection / requests.http with tokens stored locally. Execute the live security suite against the deployed gateway after all services are merged.
7. Verify DynamoDB contents, conditional conflicts, TTL configuration, Lambda redeploy persistence and gateway OPTIONS routes. Run two parallel same-name creates: exactly one should succeed.
8. Inspect desktop and mobile pages, keyboard operation, required-field validation, denied admin navigation, unavailable tiles and API errors. Capture screenshots with no credentials visible.

## Test evidence

Local result on 8 December 2026: 21 backend and DOM test groups passed. This includes DynamoDB pagination, BatchGet retries and the actual Lambda adapter source-IP path. Output is recorded in evidence/shehab-tests.txt. Live Floci, browser screenshots, CloudWatch and the integrated 16-case security run require the running team deployment and are not recorded as passed.
