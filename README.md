# Campus Bus Tracker

Shehab's branch implements Service 1 (routes and stops), shared authentication, browser pages, an OpenStreetMap map, and security test tooling. Timetables, announcements, favorites, monitoring and the full cloud deployment are team integration work.

## Run locally

Use Node.js 24 or newer and the team's Floci instance. Configure the AWS CLI `floci` profile with local emulator credentials and region `us-east-1`; do not use real AWS credentials for local development.

```sh
# Repository root: requires Docker Desktop
docker compose -f infra/floci/docker-compose.yml up -d
cd backend
npm ci
cp .env.example .env
npm run setup:shehab
```

Then create the Service 2 and favorites tables with `npm run setup:aya`. Set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` in the ignored `backend/.env`, then run `npm run seed:admin`, and `npm run seed:demo` for demo stops, routes, timetables and announcements. This creates an admin only if the email does not exist. Public registration always creates students. Clear the admin seed password from `.env` after use.

```sh
# Terminal 1, backend/
npm start
# Terminal 2, repository root
python3 -m http.server 8080 --directory frontend
```

Open http://localhost:8080. Register a student or log in as the seeded admin. Admins can create stops, create a route, assign ordered stops, edit records and deactivate them. Route details display the active stops and map. Deactivated records remain in DynamoDB; the API supports reactivation by PATCH when the ID is known.

`frontend/config.js` contains the deployed gateway URL. On port 8080, `frontend/js/config.js` chooses the local API. Keep the deployed URL and HTML CSP connect allow-list aligned when changing deployment hostnames.

## Verify

```sh
cd backend
npm test
npm run zip
cd ..
python3 tests/secret-review.py
bash tests/security-tests.sh
```

The automated tests use a command-level DynamoDB fake and a DOM harness. They do not prove Floci/IAM/Gateway behavior. The live security suite uses curl, creates disposable test accounts, and requires the integrated Floci deployment. It prints PASS, FAIL or SKIP; exit code 2 means manual evidence or fixtures are missing. Login throttling runs last; wait 15 minutes between live runs from the same IP.

## Deploy and integrate

The existing Windows entry point is `infra/setup-floci.ps1`. It now packages the new backend folders, bootstraps Service 1/auth tables, adds the routes in `infra/apigw-routes.txt` and their OPTIONS routes, and configures the Floci DynamoDB endpoint. Run `npm ci --omit=dev` in a deployment checkout before packaging to keep development dependencies out of Lambda. Floci must be running and reachable as `floci:4566` inside its Lambda containers.

See [interfaces](docs/interfaces.md), [API contract](docs/api-contract.md), [test plan](docs/api-test-plan.md), [security results](docs/security-tests.md), and [Shehab's implementation and handoff](docs/shehab-contribution.md). REST Client requests are in `backend/requests.http`; import `tests/postman_collection.json` into Postman. Set credentials locally in Postman, never in committed files.

Repository work is on `shehab`. Review and commit the changes under your own account, open a PR into `main`, and have another team member review it. Personal proof-of-work repository setup, repository permissions, PR links and demo screenshots require the real team accounts and evidence; no such evidence is fabricated here.
