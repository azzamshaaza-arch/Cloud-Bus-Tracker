# Authentication and Service 1 API

Base URL: local `http://localhost:3000`, or API_URL from infra/vars.sh for Floci. Send `Content-Type: application/json` for POST/PATCH/PUT, including `{}` for logout. Authentication is `Authorization: Bearer <token>`.

Public list responses are arrays. Route detail replaces stop references with full active stop objects, sorted by order. Mutation responses return the saved record; deletes return 204 with no body. Errors are `{ "error": { "code": "INVALID_INPUT", "message": "..." } }`. Unknown endpoints return 404; malformed JSON 400; bodies above 10 KB 413; wrong media type 415; unexpected errors 500 without internal details.

| Method and path | Body or query | Access | Success |
| --- | --- | --- | --- |
| GET /api/health | — | Public | 200 {status,environment,runtime} |
| POST /api/auth/register | {name,email,password}; supplied role ignored | Public | 201 safe student user |
| POST /api/auth/login | {email,password} | Public | 200 {token,user} |
| GET /api/auth/me | — | Authenticated | 200 {userId,email,name,role} |
| POST /api/auth/logout | {} | Authenticated | 204 |
| GET /api/routes | ?q= (max 50 characters) | Public | 200 active routes |
| GET /api/routes/{id} | — | Public | 200 active route with active ordered stops |
| GET /api/admin/routes | — | Admin | 200 active and inactive routes, including route IDs |
| GET /api/admin/stops | — | Admin | 200 active and inactive stops, including stop IDs |
| POST /api/routes | {name,description?} | Admin | 201 route |
| PATCH /api/routes/{id} | Any of {name,description,status} | Admin | 200 route |
| DELETE /api/routes/{id} | — | Admin | 204; marks inactive |
| PUT /api/routes/{id}/stops | {stops:[{stopId,order}]} | Admin | 200 route |
| GET /api/stops | ?q= (max 50 characters) | Public | 200 active stops |
| POST /api/stops | {name,lat,lng} | Admin | 201 stop |
| PATCH /api/stops/{id} | Any of {name,lat,lng,status} | Admin | 200 stop |
| DELETE /api/stops/{id} | — | Admin | 204; marks inactive |

User names are 2–80 characters, emails are normalized to lowercase and at most 255 characters, and registration passwords are 10–128 characters with a letter and a digit. Login accepts shorter passwords so incorrect passwords receive the same generic credential response. Duplicate emails return 409 EMAIL_TAKEN. Five failed logins per IP or email in fifteen minutes block further login attempts with 429 TOO_MANY_ATTEMPTS. Sessions expire after two hours and logout deletes the session immediately.

Route names are 3–80 characters and unique ignoring case, including inactive routes. Descriptions are at most 500 characters. Stop names are 2–80 characters; latitude and longitude must be JSON numbers in [-90,90] and [-180,180]. Text tags are stripped before storage. Status is active or inactive. IDs match `[A-Za-z0-9-]{1,40}`. Unknown mutation fields are rejected, except registration's role is intentionally ignored. Empty PATCH objects are invalid.

Ordered stops contain 1–30 distinct active stop IDs with distinct positive integer orders. A reference to a missing/inactive stop gives 400 INVALID_STOP. A missing route/stop gives 404 NOT_FOUND. Duplicate names or optimistic concurrency conflicts give 409 ROUTE_CONFLICT. Public requests never expose an inactive route. A temporarily incomplete BatchGet after retries returns 503 SERVICE_UNAVAILABLE.

## Role matrix

| Capability | Visitor | Student | Admin |
| --- | --- | --- | --- |
| Read active routes/stops and map | Yes | Yes | Yes |
| Register a student / log in | Yes | Yes | Yes |
| Read own identity / log out | No | Yes | Yes |
| Create, update, deactivate routes/stops | No | No | Yes |
| Assign ordered route stops | No | No | Yes |
| Create admin accounts publicly | No | No | No |
| Read timetables and next departures | No | Yes | Yes |
| Read active announcements | Yes | Yes | Yes |
| Create, edit, delete timetables, departures, announcements | No | No | Yes |

Favorites permissions belong to Service 3.

## Service 2: timetables, departures and announcements (Aya)

Times are Africa/Cairo. Days are numbered 0 = Sunday to 6 = Saturday. Weekday timetables run Sunday–Thursday and weekend timetables Friday–Saturday. While a seasonal timetable is valid, it replaces the weekday and weekend timetables of its route.

| Method and path | Body or query | Access | Success |
| --- | --- | --- | --- |
| GET /api/timetables | ?routeId= & date=YYYY-MM-DD (default today), or ?routeId= & view=all | Authenticated | 200 {route,date,dayOfWeek,timetables:[…,departures]} |
| POST /api/timetables | {routeId,name,kind,effectiveFrom,effectiveTo} | Admin | 201 timetable |
| PATCH /api/timetables/{id} | Any of {name,effectiveFrom,effectiveTo,status} | Admin | 200 timetable |
| DELETE /api/timetables/{id} | — | Admin | 204; also deletes its departures |
| POST /api/timetables/{id}/departures | {departures:[{stopId,time,dayOfWeek}]} (1–100) | Admin | 201 {created,departures} |
| DELETE /api/departures/{id} | — | Admin | 204 |
| GET /api/departures/next | ?stopId= & limit=1–10 (default 3) | Authenticated | 200 {stopId,stopName,now,departures:[{routeName,time,minutesAway}]} |
| GET /api/announcements | ?routeId= & stopId= (optional) | Public | 200 active announcements |
| GET /api/announcements/all | — | Admin | 200 all announcements |
| POST /api/announcements | {type,message,routeId?,stopId?,startsAt?,endsAt} | Admin | 201 announcement |
| PATCH /api/announcements/{id} | Any of the POST fields; routeId/stopId null = campus-wide | Admin | 200 announcement |
| DELETE /api/announcements/{id} | — | Admin | 204 |

Rules and errors: timetable names are 3–80 characters, and `kind` is weekday, weekend or seasonal. `effectiveTo` must be on or after `effectiveFrom` (400 INVALID_DATE_RANGE). `kind` and `routeId` cannot change after creation. Departure times are HH:MM. A departure's stop must be on the route (400 STOP_NOT_ON_ROUTE). Its day must fit the kind (400 DAY_NOT_IN_TIMETABLE). The same stop, day and time cannot appear twice in one timetable (409 DUPLICATE_DEPARTURE). Announcement types are delay, cancellation, detour and info. Messages are 5–300 characters after HTML is removed, `endsAt` must be after `startsAt`, and an announcement lasts at most `announcementMaxDays` (default 30, from Secrets Manager `cbt/config`). Unknown fields give 400 UNKNOWN_FIELD. A missing route, stop, timetable, departure or announcement gives 404.
