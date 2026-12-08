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

Favorites and timetable permissions belong to their owners' services and are not implemented by this branch.
