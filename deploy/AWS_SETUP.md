# AWS setup (one time)

This creates the production environment. After it, every merge to `main` deploys automatically.

```
CloudFront (HTTPS) ── /*      ──► S3 bucket (React build, private, via Origin Access Control)
                   └─ /api/*  ──► EC2 (Docker container, port 80) ──► RDS PostgreSQL (private)
GitHub Actions ── OIDC role ──► ECR (images), SSM (deploy command), S3 + CloudFront (client)
```

Region used below: **ap-south-1 (Mumbai)**. Keep everything in one region.

> **Cost:** RDS and EC2 bill per hour once outside your account's free allowance, and public IPv4
> addresses (including Elastic IPs) are billed hourly. Check what your account's free tier or credits
> cover, set a budget alert first (step 0), and stop or delete resources when you don't need them (last section).

## 0. Account safety

1. Turn on MFA for the root user. Don't use root day-to-day: create an IAM user (or IAM Identity Center user) with admin access and MFA, and use that.
2. Billing → Budgets → create a monthly cost budget (e.g. $5) with an email alert.

## 1. ECR repository (Docker images)

ECR → Create repository → name `campus-mobility-api`, private. Note the URI.

## 2. Security groups (VPC → Security groups, default VPC)

| Name | Inbound rule |
|---|---|
| `campus-ec2-sg` | HTTP 80 from the managed prefix list **com.amazonaws.global.cloudfront.origin-facing** (only CloudFront can reach the API) |
| `campus-rds-sg` | PostgreSQL 5432 from source **campus-ec2-sg** |

## 3. RDS PostgreSQL

RDS → Create database → Standard create:
- Engine **PostgreSQL 16**, template **Free tier** (if offered) or Dev/Test, single-AZ
- Instance `db.t4g.micro` (or the smallest free-tier option shown), storage 20 GB gp3
- DB identifier `campus-mobility-db`, master username `campus_admin`, a strong password (save it)
- Connectivity: default VPC, **Public access: No**, security group **campus-rds-sg**
- Additional configuration → Initial database name **campus_mobility**

Note the endpoint, e.g. `campus-mobility-db.xxxx.ap-south-1.rds.amazonaws.com`.

## 4. EC2 instance

IAM → Roles → Create role → trusted entity **EC2** → attach **AmazonSSMManagedInstanceCore** and **AmazonEC2ContainerRegistryReadOnly** → name `campus-ec2-role`.

EC2 → Launch instance:
- **Amazon Linux 2023**, type `t3.micro` (or free-tier eligible), no key pair needed (we use SSM)
- Security group **campus-ec2-sg**, IAM instance profile **campus-ec2-role**
- Advanced details → User data:

```bash
#!/bin/bash
dnf install -y docker
systemctl enable --now docker
mkdir -p /opt/campus-mobility/certs
curl -fsSL -o /opt/campus-mobility/certs/global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
```

Allocate an **Elastic IP** and associate it with the instance, so its public DNS name stays the same (CloudFront points at it). Note the **Public IPv4 DNS** (`ec2-…compute.amazonaws.com`).

Create the environment file: EC2 → instance → **Connect → Session Manager** → then:

```bash
sudo tee /etc/campus-mobility.env >/dev/null <<'ENV'
NODE_ENV=production
PORT=3000
DATABASE_URL=postgres://campus_admin:YOUR_DB_PASSWORD@YOUR_RDS_ENDPOINT:5432/campus_mobility
DATABASE_SSL=true
DATABASE_CA_PATH=/certs/global-bundle.pem
TOKEN_SECRET=PASTE_A_LONG_RANDOM_STRING
SEED_DEMO=true
ENV
sudo chmod 600 /etc/campus-mobility.env
```

- `TOKEN_SECRET`: generate one locally with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
- If the DB password has special characters (`@ : / ?`), URL-encode them in `DATABASE_URL`.
- `SEED_DEMO=true` creates the demo accounts so interviewers can try the app. Set `false` for a private deployment and use `npm run create-admin`.

## 5. S3 bucket (React build)

S3 → Create bucket → e.g. `campus-mobility-web-<something-unique>`, region ap-south-1, **Block all public access: on**. CloudFront will read it privately.

## 6. CloudFront distribution

CloudFront → Create distribution:
1. **Origin 1:** the S3 bucket → Origin access: **Origin access control** (create new). After creating, copy the bucket policy CloudFront offers into the bucket's permissions.
2. Default behavior (S3): Viewer protocol **Redirect HTTP to HTTPS**, cache policy **CachingOptimized**. Default root object **index.html**.
3. **Origin 2:** add origin → domain = the EC2 **Public IPv4 DNS**, protocol **HTTP only**, port 80. Response timeout 60 s.
4. **Behavior** for path **`/api/*`** → origin 2:
   - Viewer protocol: Redirect HTTP to HTTPS
   - Allowed methods: **GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE**
   - Cache policy: **CachingDisabled** (also lets the SSE stream through unbuffered)
   - Origin request policy: **AllViewerExceptHostHeader** (with caching off this forwards the `Authorization` header)

Note the **distribution ID** and the domain (`dxxxx.cloudfront.net`). The SSE heartbeat (25 s) keeps idle live connections inside CloudFront's timeout.

## 7. GitHub → AWS access with OIDC (no stored keys)

IAM → Identity providers → Add provider → **OpenID Connect**, URL `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.

IAM → Roles → Create role → **Web identity** → that provider, audience `sts.amazonaws.com` → name `github-deploy-campus-mobility`. Then edit its **trust policy** so only your repo's production environment can use it:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": "repo:GITHUB_USER/REPO_NAME:environment:production"
      }
    }
  }]
}
```

Add this **inline permissions policy** (least privilege; fill in the placeholders):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*" },
    { "Effect": "Allow", "Action": ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"],
      "Resource": "arn:aws:ecr:ap-south-1:ACCOUNT_ID:repository/campus-mobility-api" },
    { "Effect": "Allow", "Action": "ssm:SendCommand",
      "Resource": ["arn:aws:ec2:ap-south-1:ACCOUNT_ID:instance/INSTANCE_ID",
                   "arn:aws:ssm:ap-south-1::document/AWS-RunShellScript"] },
    { "Effect": "Allow", "Action": ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations"], "Resource": "*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::BUCKET_NAME" },
    { "Effect": "Allow", "Action": ["s3:PutObject", "s3:DeleteObject", "s3:GetObject"], "Resource": "arn:aws:s3:::BUCKET_NAME/*" },
    { "Effect": "Allow", "Action": "cloudfront:CreateInvalidation",
      "Resource": "arn:aws:cloudfront::ACCOUNT_ID:distribution/DISTRIBUTION_ID" }
  ]
}
```

## 8. GitHub repository settings

Settings → Environments → create **production**.
Settings → Secrets and variables → Actions:

| Type | Name | Value |
|---|---|---|
| Secret | `AWS_ROLE_ARN` | ARN of `github-deploy-campus-mobility` |
| Variable | `AWS_REGION` | `ap-south-1` |
| Variable | `ECR_REPOSITORY` | `campus-mobility-api` |
| Variable | `EC2_INSTANCE_ID` | `i-…` |
| Variable | `S3_BUCKET` | your bucket name |
| Variable | `CLOUDFRONT_DISTRIBUTION_ID` | `E…` |
| Variable | `APP_URL` | `https://dxxxx.cloudfront.net` |

## 9. First deploy and checks

Push to `main` (or Actions → Deploy → Run workflow). The workflow runs the tests, pushes the image, deploys to EC2, uploads the client and smoke-tests `/api/v1/health`.

Then:
- Open `https://dxxxx.cloudfront.net`, log in as passenger and driver in two windows, check live updates.
- Load test the real deployment: `k6 run -e BASE_URL=https://dxxxx.cloudfront.net bench/load-test.k6.js` and record p95.
- Benchmarks against the deployment are only meaningful if you note where you ran them from.

## Troubleshooting

| Symptom | Check |
|---|---|
| Deploy step fails at SSM | Instance shows in Systems Manager → Fleet Manager? (role attached, instance running) |
| `/api` returns 502/504 | Container running? `docker ps`, `docker logs campus-api` via Session Manager; EC2 SG allows the CloudFront prefix list |
| API can't reach DB | RDS SG allows `campus-ec2-sg`; `DATABASE_SSL=true`; CA file present in `/opt/campus-mobility/certs` |
| 401 on every API call | `/api/*` behavior uses CachingDisabled + AllViewerExceptHostHeader |
| Old frontend after deploy | Invalidation ran? Hard refresh the browser |

## Stopping costs

- Pause: stop the EC2 instance and the RDS instance (RDS restarts itself after 7 days if stopped).
- Remove completely: delete the CloudFront distribution (disable first), RDS instance (skip final snapshot if not needed), EC2 instance, **release the Elastic IP**, S3 bucket contents, and ECR images.
