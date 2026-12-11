# Shared interfaces

These interfaces implement the supplied Shehab task plan. Names are CommonJS exports. This branch adds minimal database and audit adapters because the starter had neither; Aya and Shaza should preserve the interfaces when merging their implementations.

| Export | File | Contract |
| --- | --- | --- |
| `db`, `T` | backend/db.js | DynamoDBDocumentClient; table names use TABLE_* environment overrides |
| `requireAuth`, `requireRole(role)` | backend/middleware/auth.js | Loads current database role; sets req.user = { userId, email, name, role }; sends 401 or 403 |
| `sha256`, `hashPassword` | backend/services/auth.js | SHA256 session digest; async salted scrypt password encoding salt:hash |
| `getStopById(id)` | backend/services/stops.js | Stop object or null, including inactive records; callers must check status |
| `searchStops(q)` | backend/services/stops.js | Active stops containing the lowercase query, alphabetically sorted |
| `checkText`, `checkId`, `checkNumber`, `checkEnum`, `checkDate`, `checkTime` | backend/middleware/validate.js | Returns error message or null; no coercion of numbers |
| `assert(message)` | backend/middleware/validate.js | Throws a 400 INVALID_INPUT when given an error message |
| `sendError(res,status,code,message)` | backend/middleware/errors.js | { error: { code, message } } |
| `log(level,event,data)` | backend/middleware/logger.js | JSON line; explicit safe field allow-list |
| `audit(req,action,resource)` | backend/middleware/audit.js | Appends CbtAuditLog item and emits ADMIN_CHANGE |
| `queryAll`, `scanAll`, `batchGetByIds`, `batchWriteAll` | backend/db.js | Aya: paged Query/Scan; batched BatchGet (100) and BatchWrite (25) with retries |
| `getNextDepartures(stopId, now, limit)` | backend/services/departures.js | Aya: [{departureId, routeId, routeName, stopId, time, minutesAway, timetableKind}] |
| `getActiveAnnouncements({stopIds, routeIds}, now)` | backend/services/announcements.js | Aya: active announcements that are campus-wide or match the stops/routes |
| `getConfig()` | backend/services/config.js | Aya: settings from Secrets Manager cbt/config, cached per cold start |
| `apiRequest(path,options)` | frontend/js/api.js | JSON body object; returns parsed JSON or null for 204; throws Error with status/code |
| `showStopsMap(elementId,stops,drawLine)` | frontend/js/stops-map.js | Reusable Leaflet map; popup labels use textContent; returns map or null |

## Data contract

| Table | Partition key | Sort key | Attributes |
| --- | --- | --- | --- |
| CbtUsers | email | — | userId, name, role, passwordHash |
| CbtSessions | tokenHash | — | email, userId, expiresAt (epoch seconds and TTL) |
| CbtLoginAttempts | subject | at | ip#address or email#address; ISO timestamp plus UUID; expiresAt TTL |
| CbtRoutes | routeId | — | name, nameLower, description, status, stops: [{stopId,order}], version |
| CbtStops | stopId | — | name, nameLower, lat, lng, status |
| CbtAuditLog | day | at | ISO day; ISO timestamp plus UUID; timestamp, userId, action, resource |
| CbtTimetables | timetableId | — | routeId, name, kind, effectiveFrom, effectiveTo, status; GSI RouteIndex (routeId) |
| CbtDepartures | departureId | — | timetableId, routeId, stopId, time, dayOfWeek, dowTime ("1#07:30"); GSIs StopTimeIndex (stopId, dowTime), TimetableIndex (timetableId, dowTime) |
| CbtAnnouncements | announcementId | — | type, message, routeId?, stopId?, startsAt, endsAt (UTC ISO) |
| CbtFavorites | userId | stopId | created by setup-aya.js for Service 3 |

Route name reservations share CbtRoutes with internal keys `name#<sha256(lowercase name)>` and an `owner` attribute. They have no status and never appear in public scans. Transactions conditionally reserve names and write versioned route items; rename deletes only the old reservation. IAM permits DeleteItem only for those reservation keys. Public route deletion remains a status update. Seed scripts should create routes through `services/routes.create` so reservations exist. Legacy seed items are checked by scan, but concurrent imports bypassing that service cannot guarantee uniqueness.

Session reads and login failure queries are strongly consistent. DynamoDB TTL cleanup is asynchronous, so authentication explicitly checks expiry and login queries explicitly filter by time. Login limits query both IP and email, and reject after five failed attempts in fifteen minutes. The IP comes from the original gateway requestContext, or the direct socket for local development, never a client forwarding header. Parallel attempts can pass the query before their failures are written; atomic reservation counters would be needed for a strict concurrency ceiling.

## Integration tasks

Aya: reconcile the table schema and environment aliases, use hashPassword when seeding admins, and mount Service 2 routers before the app's 404 handler. Add timetable/announcement tabs to admin.html and links to nav.js when those pages exist.

Shaza: preserve req.log and audit interfaces, reconcile the audit keys above with the monitor schema, mount Service 3/admin routers, and extend infra/apigw-routes.txt for their endpoints. The existing policy needs its RouteNameReservations statement applied to the deployed role; Floci does not prove IAM enforcement. The S3 deploy already syncs frontend recursively, including Leaflet's local images and license.

The existing Secrets Manager deployment stores configuration, but this branch reads table names from environment variables. Aya's cold-start config loader remains her integration task. A session signing secret is not required for random opaque tokens stored by hash.

Audit writes happen after domain writes. If the audit store fails, the API returns a generic 500 even though the domain update may already have succeeded. Check state before retrying; a shared transaction/outbox is the next improvement. Stops may be deactivated while another request updates a route; public detail omits inactive stops. Coordinated multi-item transactions would strengthen this rule.
