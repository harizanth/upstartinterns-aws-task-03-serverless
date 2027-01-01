# UpStartInterns AWS Task 03 — Serverless Application Design

Serverless backend for the WonderM4chin Shorts website, continuing Task 01 (service map + cost model) and Task 02 (IAM least privilege).

## Flow: trigger → function → storage

```
Visitor → CloudFront → private S3 (site files)
                    └→ API Gateway (HTTP API, trigger)
                         ├─ POST /api/like    → Lambda → DynamoDB (like counter)
                         └─ POST /api/contact → Lambda → DynamoDB (message) → SES (owner email)
```

- **Trigger:** API Gateway HTTP API routes `/api/like` and `/api/contact` (throttled, CORS locked to the site domain).
- **Function:** one Lambda handler (`src/handler.js`) with input validation and structured JSON logging. Contact messages are saved to DynamoDB **before** the SES email, so a failed email never loses a message.
- **Storage:** DynamoDB on-demand, single table `wonderm4chin-app` (`pk`/`sk`): `VIDEO#<id>/LIKES` atomic counter, `MESSAGE#<id>/META` contact messages. Point-in-time recovery on.

Full design: [ARCHITECTURE.md](ARCHITECTURE.md) — API design, data design, scaling, failure handling, security, observability, cost.

## Run the tests

```bash
npm test        # node --test, AWS SDK mocked — no AWS account needed
```

5 unit tests: like increment, like validation (400), contact save + email, contact validation (400), and the error path (DynamoDB failure → 500, not a crash).

## IAM role (least privilege, from Task 02)

One role per job, no wildcard actions or resources — see `policies/`:
- `like-lambda-role.json` — `UpdateItem`/`PutItem` on the likes table + its own log group only. Cannot read messages, send email, or touch S3.
- `contact-lambda-role.json` — `PutItem` on the messages table + its own log group only.

## Cold start, timeout, memory

- 256 MB memory, 10 s timeout (real runs ~200 ms; timeout is a safety cap, not an expected duration).
- Cold starts: small bundle, no VPC, AWS SDK v3 clients created once outside the hot path where possible — cold start is a few hundred ms, invisible behind a Like button click.
- Provisioned concurrency is **not** worth it here: traffic is low and bursty, a rare cold start costs nothing extra, and provisioned concurrency bills 24/7. Revisit only if p99 latency complaints appear at sustained traffic.

## Decisions

- YouTube embeds for video — AWS never pays streaming egress.
- On-demand DynamoDB — no capacity planning, fractions of a cent at this scale.
- No secrets in code; Lambda execution roles supply temporary credentials.
- Single region (us-east-1, US audience first) — accepted trade-off for a small site.
