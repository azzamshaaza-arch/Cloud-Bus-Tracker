#!/usr/bin/env bash
# tests/s2-api-tests.sh  (Aya)  -  Service 2 API tests: normal, invalid and security cases.
# Prints PASS / FAIL per case. Paste the output into evidence/ and docs/security-tests.md.
#
# Usage (Git Bash):
#   API_URL=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... bash tests/s2-api-tests.sh
#   API_URL=$API_URL ... bash tests/s2-api-tests.sh        # on Floci, after "source infra/vars.sh"
# Runs against OUR app only. Creates a test student s2-test-student@cbt.test (password below is a test value).
set -uo pipefail

API="${API_URL:-http://localhost:3000}"
: "${ADMIN_EMAIL:?set ADMIN_EMAIL}" "${ADMIN_PASSWORD:?set ADMIN_PASSWORD}"
STUDENT_EMAIL="s2-test-student@cbt.test"
STUDENT_PASSWORD="Student-Test-Only-1"
PASS=0; FAIL=0
SOON=$(date -u -d "+2 days" +%Y-%m-%dT%H:%M:%SZ)   # announcements may last at most 30 days

# check "name" expected_status actual_status [body] [must_contain]
check() {
  local name="$1" want="$2" got="$3" body="${4:-}" contains="${5:-}"
  if [[ "$got" == "$want" && ( -z "$contains" || "$body" == *"$contains"* ) ]]; then
    echo "PASS  [$got] $name"; PASS=$((PASS+1))
  else
    echo "FAIL  [$got, wanted $want${contains:+ + \"$contains\"}] $name"; echo "      body: ${body:0:200}"; FAIL=$((FAIL+1))
  fi
}
# req METHOD PATH [TOKEN] [JSON] [CONTENT_TYPE]  ->  sets $STATUS and $BODY
req() {
  local args=(-s -o /tmp/s2body -w '%{http_code}' -X "$1" "$API$2")
  [[ -n "${3:-}" ]] && args+=(-H "Authorization: Bearer $3")
  [[ -n "${4:-}" ]] && args+=(-H "Content-Type: ${5:-application/json}" --data "$4")
  STATUS=$(curl "${args[@]}"); BODY=$(cat /tmp/s2body)
}
json_field() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" <<<"$2" | head -1; }

echo "== Login"
req POST /api/auth/login "" "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}"
ADMIN=$(json_field token "$BODY"); check "admin login" 200 "$STATUS"
req POST /api/auth/register "" "{\"email\":\"$STUDENT_EMAIL\",\"password\":\"$STUDENT_PASSWORD\",\"name\":\"S2 Test\"}"
req POST /api/auth/login "" "{\"email\":\"$STUDENT_EMAIL\",\"password\":\"$STUDENT_PASSWORD\"}"
STUDENT=$(json_field token "$BODY"); check "student login" 200 "$STATUS"

echo "== Normal cases"
req GET "/api/timetables?routeId=RT-1"; check "timetables need a login -> 401" 401 "$STATUS"
req GET "/api/departures/next?stopId=ST-1"; check "next departures need a login -> 401" 401 "$STATUS"
req GET "/api/timetables?routeId=RT-1" "$STUDENT"; check "timetables of route A today" 200 "$STATUS" "$BODY" '"timetables"'
req GET "/api/timetables?routeId=RT-1&view=all" "$STUDENT"; check "all timetables of route A (admin view data)" 200 "$STATUS" "$BODY" 'TT-A-WKE'
req GET "/api/timetables?routeId=RT-2" "$STUDENT"; check "route B today = exam timetable only (seasonal rule)" 200 "$STATUS" "$BODY" 'TT-B-EXAM'
[[ "$BODY" != *'TT-B-WKD'* ]] && { echo "PASS  route B weekday hidden by seasonal"; PASS=$((PASS+1)); } || { echo "FAIL  route B weekday still shown"; FAIL=$((FAIL+1)); }
req GET "/api/timetables?routeId=RT-3&view=all" "$STUDENT"; check "expired timetable listed in admin view" 200 "$STATUS" "$BODY" 'TT-C-OLD'
req GET "/api/timetables?routeId=RT-3" "$STUDENT"; [[ "$BODY" != *'TT-C-OLD'* ]] && { echo "PASS  expired timetable hidden from today's view"; PASS=$((PASS+1)); } || { echo "FAIL  expired timetable shown"; FAIL=$((FAIL+1)); }
req GET "/api/departures/next?stopId=ST-1&limit=3" "$STUDENT"; check "next departures from Main Gate" 200 "$STATUS" "$BODY" '"departures"'
req GET "/api/announcements"; check "active announcements (seed delay)" 200 "$STATUS" "$BODY" 'AN-SEED-1'
[[ "$BODY" != *'AN-SEED-OLD'* ]] && { echo "PASS  expired announcement not returned"; PASS=$((PASS+1)); } || { echo "FAIL  expired announcement returned"; FAIL=$((FAIL+1)); }

echo "== Admin CRUD"
req POST /api/timetables "$ADMIN" '{"routeId":"RT-1","name":"Test timetable","kind":"weekday","effectiveFrom":"2026-12-01","effectiveTo":"2027-01-31"}'
TT=$(json_field timetableId "$BODY"); check "admin creates timetable" 201 "$STATUS"
req POST "/api/timetables/$TT/departures" "$ADMIN" '{"departures":[{"stopId":"ST-1","time":"07:10","dayOfWeek":0},{"stopId":"ST-2","time":"07:14","dayOfWeek":0}]}'
DP=$(json_field departureId "$BODY"); check "admin adds 2 departures" 201 "$STATUS" "$BODY" '"created":2'
req POST "/api/timetables/$TT/departures" "$ADMIN" '{"departures":[{"stopId":"ST-1","time":"07:10","dayOfWeek":0}]}'
check "same departure again -> 409" 409 "$STATUS" "$BODY" 'DUPLICATE_DEPARTURE'
req PATCH "/api/timetables/$TT" "$ADMIN" '{"name":"Test timetable (edited)"}'; check "admin renames timetable" 200 "$STATUS" "$BODY" 'edited'
req DELETE "/api/departures/$DP" "$ADMIN"; check "admin deletes one departure" 204 "$STATUS"
req DELETE "/api/timetables/$TT" "$ADMIN"; check "admin deletes timetable + its departures" 204 "$STATUS"
req DELETE "/api/timetables/$TT" "$ADMIN"; check "delete again -> 404" 404 "$STATUS"
req POST /api/announcements "$ADMIN" '{"type":"info","message":"Test notice for the S2 script","endsAt":"'"$SOON"'"}'
AN=$(json_field announcementId "$BODY"); check "admin publishes announcement" 201 "$STATUS"
req PATCH "/api/announcements/$AN" "$ADMIN" '{"type":"delay"}'; check "admin edits announcement" 200 "$STATUS" "$BODY" '"type":"delay"'
req GET /api/announcements/all "$ADMIN"; check "admin lists all announcements" 200 "$STATUS" "$BODY" 'AN-SEED-OLD'
req DELETE "/api/announcements/$AN" "$ADMIN"; check "admin deletes announcement" 204 "$STATUS"

echo "== Invalid input (security test 5, Service 2)"
req GET "/api/timetables"; check "missing routeId -> 400" 400 "$STATUS" "$BODY" 'INVALID_ID'
req GET "/api/timetables?routeId=RT-1&date=2026-02-30" "$STUDENT"; check "impossible date -> 400" 400 "$STATUS" "$BODY" 'INVALID_DATE'
req GET "/api/timetables?routeId=RT-404" "$STUDENT"; check "unknown route -> 404" 404 "$STATUS"
req GET "/api/departures/next?stopId=ST-1&limit=50" "$STUDENT"; check "limit 50 -> 400" 400 "$STATUS" "$BODY" 'INVALID_LIMIT'
req GET "/api/departures/next?stopId=ST-404" "$STUDENT"; check "unknown stop -> 404" 404 "$STATUS"
req GET "/api/departures/next?stopId=%27%20OR%201%3D1%20--" "$STUDENT"; check "injection-looking stopId -> 400" 400 "$STATUS"
req POST "/api/timetables/TT-A-WKD/departures" "$ADMIN" '{"departures":[{"stopId":"ST-1","time":"25:99","dayOfWeek":1}]}'
check "time 25:99 -> 400" 400 "$STATUS" "$BODY" 'INVALID_TIME'
req POST "/api/timetables/TT-A-WKD/departures" "$ADMIN" '{"departures":[{"stopId":"ST-1","time":"10:00","dayOfWeek":5}]}'
check "Friday in a weekday timetable -> 400" 400 "$STATUS" "$BODY" 'DAY_NOT_IN_TIMETABLE'
req POST "/api/timetables/TT-A-WKD/departures" "$ADMIN" '{"departures":[{"stopId":"ST-6","time":"10:00","dayOfWeek":1}]}'
check "stop not on the route -> 400" 400 "$STATUS" "$BODY" 'STOP_NOT_ON_ROUTE'
req POST /api/timetables "$ADMIN" '{"routeId":"RT-1","name":"Bad","kind":"weekday","effectiveFrom":"2026-12-10","effectiveTo":"2026-12-01"}'
check "end before start -> 400" 400 "$STATUS" "$BODY" 'INVALID_DATE_RANGE'
req POST /api/timetables "$ADMIN" '{"routeId":"RT-1","name":"Mass","kind":"weekday","effectiveFrom":"2026-12-01","effectiveTo":"2026-12-10","createdBy":"hacker"}'
check "extra field (mass assignment) -> 400" 400 "$STATUS" "$BODY" 'UNKNOWN_FIELD'
req POST /api/timetables "$ADMIN" '{"routeId":"RT-404","name":"Ghost","kind":"weekday","effectiveFrom":"2026-12-01","effectiveTo":"2026-12-10"}'
check "timetable for unknown route -> 404" 404 "$STATUS"
req POST /api/announcements "$ADMIN" 'routeId=RT-1' 'text/plain'; check "text/plain body -> 415" 415 "$STATUS"
req POST /api/announcements "$ADMIN" '{"type":"delay","message":"Late","endsAt":"2000-01-01T00:00:00Z"}'
check "announcement ends before it starts -> 400" 400 "$STATUS"
BIG=$(head -c 30000 /dev/zero | tr '\0' 'a')
req POST /api/announcements "$ADMIN" "{\"type\":\"delay\",\"message\":\"$BIG\",\"endsAt\":\"2099-01-01T00:00:00Z\"}"
[[ "$STATUS" == 413 || "$STATUS" == 400 ]] && { echo "PASS  [$STATUS] 30 KB body refused, no 500"; PASS=$((PASS+1)); } || { echo "FAIL  [$STATUS] 30 KB body"; FAIL=$((FAIL+1)); }

echo "== Security"
req POST /api/announcements "" '{"type":"delay","message":"No token","endsAt":"'"$SOON"'"}'
check "no token -> 401 (test 1 style)" 401 "$STATUS"
req POST /api/announcements "$STUDENT" '{"type":"delay","message":"Fake delay by a student","endsAt":"'"$SOON"'"}'
check "student publishes announcement -> 403 (security test 3)" 403 "$STATUS" "$BODY" 'FORBIDDEN'
req POST /api/timetables "$STUDENT" '{"routeId":"RT-1","name":"Student","kind":"weekday","effectiveFrom":"2026-12-01","effectiveTo":"2026-12-10"}'
check "student creates timetable -> 403 (security test 3)" 403 "$STATUS"
req DELETE /api/timetables/TT-A-WKD "$STUDENT"; check "student deletes timetable -> 403" 403 "$STATUS"
req GET /api/announcements/all "$STUDENT"; check "student lists all announcements -> 403" 403 "$STATUS"
req POST /api/announcements "$ADMIN" '{"type":"delay","message":"<script>alert(1)</script>Delay at Library","endsAt":"'"$SOON"'"}'
XSS=$(json_field announcementId "$BODY"); MSG=$(json_field message "$BODY")
[[ "$STATUS" == 201 && "$MSG" == "Delay at Library" ]] && { echo "PASS  [201] stored XSS saved as \"$MSG\" (security test 7)"; PASS=$((PASS+1)); } || { echo "FAIL  XSS message: $MSG"; FAIL=$((FAIL+1)); }
req DELETE "/api/announcements/$XSS" "$ADMIN"

echo; echo "RESULT: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
