# UpStartInterns AWS — Task 03 Draft
## Serverless Application Design

**Application:** WonderM4chin Shorts website (continuing Task 01 service map + Task 02 IAM)
**Region:** US East (N. Virginia), us-east-1 — US audience first
**Due:** 1 Jan 2027
**Status:** Draft ready tonight (30 Dec). Check exact portal wording before submitting — format (repo / PDF / link) must match the portal, same as Task 02.

---

## 1. What the application does

A public website for a "how things work" Shorts channel. Visitors browse and watch short explainer videos (YouTube embeds, so AWS never pays video-streaming egress), tap Like on a video, and send a contact message. There are no user accounts and no always-on servers — every backend action runs only when a visitor clicks.

## 2. Architecture

```
Visitor
  │
  ▼
Route 53 (DNS) ──► CloudFront (HTTPS, ACM certificate, cache)
                      │
                      ├── /*        ──► private S3 bucket (site files, thumbnails)
                      └── /api/*    ──► API Gateway (HTTP API)
                                          │
                                          ├── POST /api/like ─────► Lambda: record-like
                                          └── POST /api/contact ──► Lambda: submit-contact
                                                                        │
                                          DynamoDB (on-demand) ◄───────┤
                                          SES (email notification) ◄───┘

CloudWatch: logs for both Lambdas + API Gateway, alarms on errors and spend
IAM: one least-privilege role per Lambda (from Task 02 — no wildcards)
```

**Request flow:** Route 53 resolves the domain → CloudFront serves the cached site over HTTPS → cache misses fetch files from a private S3 bucket (Origin Access Control, bucket never public) → calls under `/api/*` go to API Gateway → Lambda runs the logic → DynamoDB stores the result → SES emails new contact messages to the owner.

## 3. API design

| Endpoint | Method | Request body | Success response | Errors |
|---|---|---|---|---|
| `/api/like` | POST | `{ "videoId": "needle-hollow" }` | `200 { "videoId": "...", "likes": 128 }` | `400` missing/unknown videoId, `429` throttled |
| `/api/contact` | POST | `{ "name": "...", "email": "...", "message": "..." }` | `201 { "messageId": "..." }` | `400` invalid email / empty or over-long message, `429` throttled |

- Both endpoints validate input in Lambda before any database write (length caps: name ≤ 100, message ≤ 2,000 characters).
- API Gateway throttling: steady-state 10 requests/second, burst 20 — far above real traffic, low enough to stop abuse scripts.
- CORS restricted to the site's own domain only.

## 4. Data design (DynamoDB, on-demand)

Single table `wonderm4chin-app`, partition key `pk`, sort key `sk`:

| Item | pk | sk | Attributes |
|---|---|---|---|
| Like counter | `VIDEO#<videoId>` | `LIKES` | `count` (atomic `ADD` update, no read-modify-write race) |
| Contact message | `MESSAGE#<messageId>` | `META` | `name`, `email`, `message`, `createdAt` |

- On-demand billing: no capacity planning, fractions of a cent at this traffic.
- Point-in-time recovery on; TTL not used (messages kept until manually deleted).
- No personal data beyond what the visitor types into the contact form.

## 5. Compute design (Lambda)

- Two single-purpose functions, `record-like` and `submit-contact`, 256 MB memory, 10-second timeout (real runs finish in ~200 ms).
- Each function has its own IAM execution role from Task 02: `record-like` can only `UpdateItem` on the table; `submit-contact` can only `PutItem` and `ses:SendEmail` from the verified sender. Neither can read the other's data or touch S3.
- No VPC (nothing private to reach — a VPC would only add cost and cold-start latency).
- Environment variables for table name and SES sender; no secrets in code.

## 6. Scaling behaviour

- **Traffic spike (a Short goes viral):** CloudFront absorbs page views from cache; Lambda and DynamoDB on-demand scale automatically per request. No capacity to pre-provision, nothing to fall over.
- **Idle:** zero compute cost — the bill when nobody visits is only S3 storage + Route 53 hosted zone (about $0.55/month).
- **Cost ceiling:** API Gateway throttling + a CloudWatch billing alarm cap the damage from abuse or a bug.

## 7. Failure handling

| Failure | What happens | Mitigation |
|---|---|---|
| Lambda error | API returns `500`, site still loads (static) | CloudWatch alarm on Lambda errors; structured logs with request ID |
| DynamoDB throttling | Practically impossible on-demand at this scale | SDK retries with backoff (default) |
| SES send fails | Message is already saved in DynamoDB first | Save-then-email order, so no message is ever lost |
| Bad input / spam | `400` before any write | Validation + throttling + CORS lock |
| Region outage | Site down (single-region design) | Accepted trade-off for a small site; S3 + DynamoDB data is durable and the stack can be redeployed in another region |

## 8. Security summary

- HTTPS everywhere (free ACM certificate, auto-renewed).
- S3 bucket private, reachable only through CloudFront Origin Access Control.
- Least-privilege IAM per function (Task 02 policies), no wildcard actions or resources.
- No credentials in code or in the repo; Lambda roles supply temporary credentials automatically.

## 9. Observability

- CloudWatch Logs for both Lambdas and API Gateway (14-day retention to control cost).
- Two alarms: Lambda errors > 0 in 5 minutes, and estimated monthly spend above a set threshold — both notify by email.
- API Gateway access logs show status codes, so `4xx` abuse patterns are visible.

## 10. Cost (continuing Task 01 model)

At 10,000 visitors / 30,000 page views / 20,000 API calls per month, the serverless backend (API Gateway + Lambda + DynamoDB + SES) costs well under $1/month at us-east-1 list prices, inside or near free tiers; CloudFront data transfer is the largest line. Full line-by-line model is in Task 01 — this design changes no service choices, so that estimate stands.

## 11. Deployment outline

1. Create the DynamoDB table (on-demand, PITR on).
2. Create the two Lambda functions with their Task 02 IAM roles.
3. Create the HTTP API with the two routes, throttling, and CORS.
4. Upload site files to the private S3 bucket; create the CloudFront distribution with Origin Access Control and the `/api/*` behaviour pointing at API Gateway.
5. Request the ACM certificate, point Route 53 at CloudFront.
6. Verify the SES sender identity; set CloudWatch alarms.
7. Test: load the site, tap Like (counter increments), submit the contact form (row in DynamoDB + email arrives), send invalid input (clean `400`).

## 12. Trade-offs stated honestly

- Single region: simpler and cheaper, not multi-region resilient — right-sized for this site.
- YouTube embeds instead of AWS video streaming: free playback and bandwidth, at the cost of YouTube branding on the player.
- No user accounts: Likes are anonymous counts, so they can be inflated by a determined script — throttling limits this, and exact like counts are not business-critical.
