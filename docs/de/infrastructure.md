# Hosting des Portals

[English](../en/infrastructure.md) · **Deutsch** · [Русский](../ru/infrastructure.md)

Zwei Stufen: was der Prototyp heute braucht und wie ein Produktivbetrieb aussehen würde
(zugeschnitten auf AWS in Frankfurt, mit Entsprechungen für andere Plattformen am Ende).

## 1. Prototyp – ein Container

Der Server liefert sowohl die API als auch die gebaute React-App aus. Das gesamte Portal
ist daher ein einziger Container ([`Dockerfile`](../../Dockerfile)) mit einem Volume für
die SQLite-Datei.

```bash
docker build -t drone-dispatch .
docker run -p 3001:3001 -v dd-data:/data drone-dispatch
```

Jeder Container-Host ist geeignet (AWS App Runner, Fly.io, Render, eine VM mit Docker).
Das reicht für eine Demo und eine Handvoll Nutzer, nicht aber für den Produktivbetrieb:
SQLite ist eine einzelne lokale Datei, es gibt nur eine Instanz und keine Anmeldung.

Das Image ist ein Multi-Stage-Build auf `node:24-slim` (etwa 410 MB), läuft als
unprivilegierter Benutzer `node` und hat einen Health-Check auf `/api/meta`. Es wurde
gebaut und ausgeführt: Der Container liefert sowohl die API als auch die Oberfläche aus.

## 2. Produktivbetrieb – AWS, Region eu-central-1 (Frankfurt)

```mermaid
flowchart LR
  subgraph Users[Nutzer]
    CEO[CEO / Betrieb]
  end
  subgraph Edge
    R53[Route 53] --> CF[CloudFront + WAF]
  end
  CEO --> R53
  CF -->|statisch| S3W[(S3: Web-App)]
  CF -->|/api| ALB[ALB + OIDC-Login<br/>Unternehmens-SSO]
  subgraph VPC[VPC — private Subnetze, 2 AZs]
    ALB --> API[ECS Fargate<br/>API-Service ×2+]
    API --> RDS[(RDS PostgreSQL<br/>Multi-AZ)]
    API --> SQS[[SQS: Replan-Queue]]
    SQS --> PLAN[ECS Fargate<br/>Planner-Worker]
    PLAN --> RDS
    IMP[ECS-Task<br/>Importer] --> RDS
    IMP --> SQS
  end
  ERP[ERP / Shop-Export] -->|CSV| S3I[(S3: Eingang,<br/>versioniert)]
  S3I -->|EventBridge| IMP
  API -.-> CW[CloudWatch Logs,<br/>Metriken, Alarme]
  PLAN -.-> CW
  IMP -.-> CW
  CW --> SNS[SNS → E-Mail / Slack]
```

| Aspekt | Wahl | Begründung |
|---|---|---|
| Web-App | S3 + CloudFront | statische Dateien, am Edge gecacht, günstig |
| API | ECS Fargate hinter einem ALB, ≥ 2 Tasks in 2 AZs | dasselbe Container-Image wie im Prototyp; keine Server zu patchen |
| Anmeldung | ALB-OIDC-Action mit dem Unternehmens-IdP (Entra ID / Google Workspace) | das CEO-Portal darf nicht öffentlich sein; wir speichern keine Passwörter |
| Datenbank | RDS PostgreSQL, Multi-AZ | ersetzt SQLite: mehrere Schreiber, Backups, Point-in-Time-Recovery |
| Import | CSV landet in einem versionierten S3-Bucket → EventBridge → Importer-Task | jede Rohdatei bleibt erhalten, jeder Import lässt sich wiederholen und prüfen |
| Planung | SQS-Queue → Planner-Worker | die API bleibt schnell; ein langsamer exakter Lauf (ILP) blockiert keine Nutzer |
| Secrets | Secrets Manager, KMS-Verschlüsselung im Ruhezustand, TLS überall | übliche Sorgfalt |
| Observability | CloudWatch Logs + Metriken; Alarme bei Quarantänequote, Planerlaufzeit, prognostizierter Pünktlichkeitsquote < 98 % | die geschäftlichen Risiken, nicht nur CPU |
| Auslieferung | GitHub Actions: Test → Typecheck → Image-Build → ECR → Staging → Smoke-Test → Freigabe → Prod | dasselbe Gate wie in AGENTS.md, automatisiert |
| Infrastructure as Code | Terraform, getrennte Staging- und Prod-Accounts | reproduzierbar, reviewbar |
| Backups / DR | RDS PITR (7–35 Tage), S3-Versionierung | RPO im Minutenbereich, RTO < 1 h für ein Setup in einer Region |

**Datenfluss.** ERP-Export → S3 → der Importer validiert, repariert oder stellt Zeilen in
Quarantäne (derselbe Code wie heute) → schreibt Aufträge und Befunde → legt eine
*Replan*-Nachricht in SQS → der Planer berechnet den Plan und speichert ihn als neue
Version → das Portal zeigt stets die neueste Version, und die Historie erklärt, warum sich
ein Termin verschoben hat.

**Später:** Drohnen-Telemetrie (AWS IoT Core) liefert tatsächliche Abflug- und
Ankunftszeiten an den Planer zurück, sodass das Portal *Plan vs. Ist* zeigt und neu plant,
wenn ein Flug verspätet ist.

**Kosten (Größenordnung, kein Angebot):** für ein Unternehmen mit wenigen Nutzern – zwei
kleine Fargate-Tasks, eine kleine Multi-AZ-PostgreSQL-Instanz, ein ALB und CloudFront –
rund **USD 150–250 pro Monat**, getrieben vor allem von Datenbank und Load Balancer.
Prüfen Sie vor einer Entscheidung die aktuellen AWS-Preise.

## 3. Dasselbe Design auf anderen Plattformen

| AWS | Azure | Google Cloud | Selbst betrieben |
|---|---|---|---|
| CloudFront + S3 | Front Door + Storage static site | Cloud CDN + Cloud Storage | nginx |
| ECS Fargate | Container Apps | Cloud Run | Kubernetes / Docker Compose |
| RDS PostgreSQL | Azure Database for PostgreSQL | Cloud SQL | PostgreSQL + Backups |
| SQS | Service Bus | Pub/Sub | RabbitMQ / pg-boss |
| ALB OIDC | Entra ID + Easy Auth | IAP | oauth2-proxy |
| CloudWatch | Azure Monitor | Cloud Monitoring | Prometheus + Grafana |
