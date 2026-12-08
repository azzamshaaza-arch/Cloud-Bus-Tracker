# Shehab implementation and handoff

This branch supplies Service 1 end to end and the shared authentication layer assigned in Section 2 of the task document. Use this as a technical handoff; adapt the individual contribution statement to work you can explain and support with your actual commits and screenshots.

## Implemented component

Routes can be listed, searched, viewed with ordered stops, created, edited and deactivated. Stops can be searched, created, edited and deactivated. Admins can replace a route's ordered stop list. The browser provides route pages, the shared OSM map, login/registration and route/stop management tabs. All writes are authorized in the backend.

The backend follows routers → controllers → services. Authentication uses salted scrypt passwords, random 256-bit bearer tokens stored only as SHA256 hashes, a two-hour session expiry and live role reads. Login failures persist in DynamoDB, keyed by IP and normalized email. Input validators, safe error responses, CORS, security headers and sanitized text are shared helpers. Logger and audit adapters make admin writes observable without logging credentials.

## Trace one request

The admin route form calls apiRequest with POST /api/routes. That helper attaches the session token and JSON content type. API Gateway forwards the allow-listed route to Lambda; serverless-http supplies the Express request. routes/routes.js runs requireAuth and requireRole. controllers/routes.js validates and sanitizes the payload. services/routes.js checks names and performs a conditional transaction in CbtRoutes. The audit adapter appends an event in CbtAuditLog. The controller returns 201 and the form refreshes its route list.

## Data and decisions

CbtUsers uses normalized email to enforce unique accounts conditionally. CbtSessions uses a token digest so a table leak does not reveal usable session tokens. CbtLoginAttempts queries the current fifteen-minute window even if expired TTL records remain. CbtRoutes and CbtStops retain inactive records to avoid destroying shared references. Name reservations prevent concurrent same-name route creation; version checks prevent silent overwrites. Search scans all pages, suitable for this small dataset but a future scale limit.

Leaflet and its images are local assets; OSM supplies real external map tiles. The map line connects stops directly and is not routing/navigation guidance. No API data is inserted into innerHTML. Map tiles require network access; stop details remain usable when tiles fail.

## Evidence and remaining team work

Local test output lives in evidence/shehab-tests.txt. Add real route/map/admin screenshots, DynamoDB records, a 403 request, logout/expiry evidence, login-limit evidence, and CloudWatch event captures after deployment. The script and security table distinguish passing local tests from unverified deployment checks.

Aya should merge data/configuration, timetables and announcements; Shaza should merge favorites, monitoring and full deployment. Review docs/interfaces.md before changing schemas. The current setup script is Windows PowerShell; the full cross-platform setup-all.sh and recovery scripts remain deployment-owner tasks from the plan.

No commits, PRs, personal proof-of-work repositories, permission changes or branch protection settings were created in this session. Add actual repository and PR links to the final contribution statement. The `shehab` branch already existed and was used without switching branches.

## Residual limitations

Floci is local emulation and does not establish real AWS IAM enforcement. Password reset, MFA and email verification are outside this implementation. Tokens in sessionStorage remain sensitive to same-origin script compromise. Page CSP is a meta tag, which cannot enforce frame-ancestors. Search scans are not suited to very large datasets. Login failure counting has a concurrent-attempt race. Audit and domain writes are separate operations. Table schema compatibility and all cloud deployment behavior require the team integration run.
