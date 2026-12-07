# Hosting the portal

**English** · [Deutsch](../de/infrastructure.md) · [Русский](../ru/infrastructure.md)

Two stages: what the prototype needs today, and what a production setup would look like
(tailored to AWS in Frankfurt, with equivalents for other platforms at the end).

## 1. Prototype — one container

The server serves both the API and the built React app, so the whole portal is a single
container ([`Dockerfile`](../../Dockerfile)) with a volume for the SQLite file.

```bash
docker build -t drone-dispatch .
docker run -p 3001:3001 -v dd-data:/data drone-dispatch
```

Any container host works (AWS App Runner, Fly.io, Render, a VM with Docker). Good enough
for a demo and a handful of users; not for production — SQLite is a single local file,
there is one instance and no login.

The image is a multi-stage build on `node:24-slim` (about 410 MB), runs as the
unprivileged `node` user and has a health check on `/api/meta`. It has been built and
run: the container serves both the API and the UI.

## 2. Production — AWS, region eu-central-1 (Frankfurt)

```mermaid
flowchart LR
  subgraph Users
    CEO[CEO / operations]
  end
  subgraph Edge
    R53[Route 53] --> CF[CloudFront + WAF]
  end
  CEO --> R53
  CF -->|static| S3W[(S3: web app)]
  CF -->|/api| ALB[ALB + OIDC login<br/>company SSO]
  subgraph VPC[VPC — private subnets, 2 AZs]
    ALB --> API[ECS Fargate<br/>api service ×2+]
    API --> RDS[(RDS PostgreSQL<br/>Multi-AZ)]
    API --> SQS[[SQS: replan queue]]
    SQS --> PLAN[ECS Fargate<br/>planner worker]
    PLAN --> RDS
    IMP[ECS task<br/>importer] --> RDS
    IMP --> SQS
  end
  ERP[ERP / shop export] -->|CSV| S3I[(S3: incoming,<br/>versioned)]
  S3I -->|EventBridge| IMP
  API -.-> CW[CloudWatch logs,<br/>metrics, alarms]
  PLAN -.-> CW
  IMP -.-> CW
  CW --> SNS[SNS → e-mail / Slack]
```

| Concern | Choice | Why |
|---|---|---|
| Web app | S3 + CloudFront | static files, cached at the edge, cheap |
| API | ECS Fargate behind an ALB, ≥ 2 tasks in 2 AZs | the same container image as the prototype; no servers to patch |
| Login | ALB OIDC action with the company IdP (Entra ID / Google Workspace) | the CEO portal must not be public; no passwords stored by us |
| Database | RDS PostgreSQL, Multi-AZ | replaces SQLite: several writers, backups, point-in-time recovery |
| Import | CSV lands in a versioned S3 bucket → EventBridge → importer task | every raw file is kept, so any import can be re-run and audited |
| Planning | SQS queue → planner worker | the API stays fast; a slow exact (ILP) run does not block users |
| Secrets | Secrets Manager, KMS encryption at rest, TLS everywhere | standard hygiene |
| Observability | CloudWatch logs + metrics; alarms on quarantine rate, planner duration, forecast on-time rate < 98 % | the business risks, not only CPU |
| Delivery | GitHub Actions: test → typecheck → build image → ECR → staging → smoke test → approval → prod | same gate as in AGENTS.md, automated |
| Infrastructure as code | Terraform, separate staging and prod accounts | reproducible, reviewable |
| Backups / DR | RDS PITR (7–35 days), S3 versioning | RPO minutes, RTO < 1 h for a single-region setup |

**Data flow.** ERP export → S3 → importer validates, repairs or quarantines rows (the same
code as today) → writes orders and issues → puts a *replan* message on SQS → planner
computes the plan and stores it as a new version → the portal always shows the latest
version, and the history explains why a date moved.

**Later:** drone telemetry (AWS IoT Core) feeds actual departure and arrival times back into
the planner, so the portal shows *planned vs actual* and re-plans when a trip is late.

**Cost (order of magnitude, not a quote):** for one company with a few users — two small
Fargate tasks, a small Multi-AZ PostgreSQL instance, an ALB and CloudFront — roughly
**USD 150–250 per month**, dominated by the database and the load balancer. Check current
AWS prices before committing.

## 3. Same design on other platforms

| AWS | Azure | Google Cloud | Self-hosted |
|---|---|---|---|
| CloudFront + S3 | Front Door + Storage static site | Cloud CDN + Cloud Storage | nginx |
| ECS Fargate | Container Apps | Cloud Run | Kubernetes / Docker Compose |
| RDS PostgreSQL | Azure Database for PostgreSQL | Cloud SQL | PostgreSQL + backups |
| SQS | Service Bus | Pub/Sub | RabbitMQ / pg-boss |
| ALB OIDC | Entra ID + Easy Auth | IAP | oauth2-proxy |
| CloudWatch | Azure Monitor | Cloud Monitoring | Prometheus + Grafana |
