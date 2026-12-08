// k6 load test for the Campus Bus Tracker API on Floci
// Run:  k6 run -e API_URL=$API_URL tests/load/health-load.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '20s', target: 10 }, // ramp up to 10 virtual users
    { duration: '40s', target: 10 }, // hold
    { duration: '10s', target: 0 },  // ramp down
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],   // fewer than 1% errors
    http_req_duration: ['p(95)<800'], // 95% of requests under 800 ms
  },
};

const API_URL = __ENV.API_URL;

export default function () {
  const res = http.get(`${API_URL}/api/health`);
  check(res, {
    'status is 200': (r) => r.status === 200,
    'runs on lambda': (r) => r.json('runtime') === 'lambda',
  });
  sleep(1);
}
