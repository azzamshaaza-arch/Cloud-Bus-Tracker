// k6 load test on real endpoints through API Gateway (Shaza)
// Run: k6 run -e API_URL=$API_URL tests/load/app-load.js
// Next departures need a login, so setup() registers and logs in one test-only student.
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '15s', target: 10 },
    { duration: '30s', target: 10 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<800'],
    'http_req_duration{name:routes}': ['p(95)<800'],
    'http_req_duration{name:next}': ['p(95)<800'],
  },
};

const API = __ENV.API_URL;
const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } };

export function setup() {
  const user = { email: 'k6-load-student@cbt.test', password: 'K6-Test-Only-1', name: 'K6 Load' };
  http.post(`${API}/api/auth/register`, JSON.stringify(user), JSON_HEADERS);
  const login = http.post(`${API}/api/auth/login`, JSON.stringify({ email: user.email, password: user.password }), JSON_HEADERS);
  check(login, { 'test student login 200': (r) => r.status === 200 });
  return { token: login.json('token') };
}

export default function (data) {
  const routes = http.get(`${API}/api/routes`, { tags: { name: 'routes' } });
  check(routes, { 'routes 200': (r) => r.status === 200 });
  const next = http.get(`${API}/api/departures/next?stopId=ST-1&limit=3`, {
    tags: { name: 'next' }, headers: { Authorization: `Bearer ${data.token}` },
  });
  check(next, { 'next departures 200': (r) => r.status === 200 });
  sleep(1);
}