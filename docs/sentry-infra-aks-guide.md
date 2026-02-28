# Sentry Self-hosted 建置說明書（Infra 團隊）

> 適用對象：Infra / DevOps 工程師  
> 部署環境：Azure Kubernetes Service (AKS)  
> 方案：GlitchTip（Sentry SDK 相容，輕量自架方案）

---

## 目錄

1. [方案選擇：Sentry.io vs Self-hosted](#1-方案選擇sentryio-vs-self-hosted)
2. [GlitchTip vs 官方 Sentry Self-hosted](#2-glitchtip-vs-官方-sentry-self-hosted)
3. [架構總覽](#3-架構總覽)
4. [AKS 資源需求](#4-aks-資源需求)
5. [前置作業](#5-前置作業)
6. [部署 GlitchTip on AKS](#6-部署-glitchtip-on-aks)
7. [設定 Ingress 與 TLS](#7-設定-ingress-與-tls)
8. [PostgreSQL 與 Redis（Azure 託管服務）](#8-postgresql-與-redisazure-託管服務)
9. [備份策略](#9-備份策略)
10. [DSN 發放流程（給前端）](#10-dsn-發放流程給前端)
11. [CI/CD Source Maps 上傳](#11-cicd-source-maps-上傳)
12. [監控與告警](#12-監控與告警)
13. [升級維護](#13-升級維護)

---

## 1. 方案選擇：Sentry.io vs Self-hosted

| 考量因素 | Sentry.io Free | Sentry.io Team ($26/人/月) | Self-hosted on AKS |
|---|---|---|---|
| 月費 | $0 | ~$26×人數 | $0 軟體費（AKS 資源費另計） |
| Error 上限 | 5,000/月 | 50,000/月起 | ✅ 無限制 |
| 資料儲存位置 | 美國 Sentry 伺服器 | 美國 Sentry 伺服器 | ✅ Azure 自有環境 |
| 資料主權 / GDPR | ⚠️ 資料出境 | ⚠️ 資料出境 | ✅ 完全掌控 |
| 維護負擔 | ✅ 零 | ✅ 零 | ⚠️ 需 Infra 維護 |
| 適合規模 | 個人 / 小型 PoC | 中小團隊 | ✅ 企業 / 有資安需求 |

**結論：有 AKS 環境的企業團隊，建議採用 Self-hosted。**  
資料完全留在 Azure 內，不受每月額度限制，且前端 SDK 無需任何修改，只需更換 DSN。

---

## 2. GlitchTip vs 官方 Sentry Self-hosted

| | 官方 Sentry Self-hosted | GlitchTip |
|---|---|---|
| 容器數量 | 20+ 個服務（Kafka、ClickHouse、Snuba、Relay...） | 4 個服務（web、worker、postgres、redis） |
| 最低記憶體需求 | ~16 GB RAM | ~2 GB RAM |
| Sentry SDK 相容性 | ✅ 100% | ✅ 相容（同 API） |
| Helm Chart | ✅ 官方提供 | ✅ 社群提供 |
| Session Replay | ✅ | ❌ 不支援 |
| Performance Tracing | ✅ | ⚠️ 基本支援 |
| 維護複雜度 | 高 | 低 |
| 授權 | BSL（限制競業使用） | MIT |

**建議：**
- 只需要 **Error Monitoring** → 選 **GlitchTip**（成本低、維護簡單）
- 需要 **Session Replay + Performance Tracing** → 選 **官方 Sentry Self-hosted**

---

## 3. 架構總覽

```
┌─────────────────────── Azure AKS Cluster ──────────────────────────┐
│                                                                      │
│  ┌─────────────┐    ┌─────────────┐    ┌──────────────────────┐    │
│  │  glitchtip  │    │  glitchtip  │    │   glitchtip-migrate  │    │
│  │    web      │    │   worker    │    │   (Job, 初始化 DB)    │    │
│  │  :8000      │    │  (Celery)   │    └──────────────────────┘    │
│  └──────┬──────┘    └──────┬──────┘                                │
│         │                  │                                        │
│  ┌──────▼──────────────────▼──────┐                                │
│  │         Azure Cache for Redis  │                                │
│  └────────────────────────────────┘                                │
│  ┌────────────────────────────────┐                                │
│  │    Azure Database for PostgreSQL│                               │
│  └────────────────────────────────┘                                │
│                                                                      │
│  ┌──────────────────────┐                                           │
│  │  nginx Ingress       │  ← https://glitchtip.your-domain.com     │
│  │  + cert-manager TLS  │                                           │
│  └──────────────────────┘                                           │
└──────────────────────────────────────────────────────────────────────┘

前端 JS Bundle（DSN 內含）→ 瀏覽器 → Ingress → glitchtip-web
```

---

## 4. AKS 資源需求

### GlitchTip（最低建議）

| 服務 | CPU Request | Memory Request | 備註 |
|---|---|---|---|
| glitchtip-web | 250m | 512Mi | 可水平擴展 |
| glitchtip-worker | 250m | 512Mi | Celery worker |
| PostgreSQL | 使用 Azure Database for PostgreSQL | | |
| Redis | 使用 Azure Cache for Redis（Basic C0） | | |

**Node Pool 建議：** Standard_D2s_v3（2 vCPU / 8 GB）× 1~2 nodes

---

## 5. 前置作業

```bash
# 1. 確認 AKS context
kubectl config current-context

# 2. 建立 namespace
kubectl create namespace monitoring

# 3. 安裝 nginx ingress controller（如果還沒有）
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx
helm install ingress-nginx ingress-nginx/ingress-nginx \
  --namespace ingress-nginx --create-namespace

# 4. 安裝 cert-manager（用於 Let's Encrypt TLS）
helm repo add jetstack https://charts.jetstack.io
helm install cert-manager jetstack/cert-manager \
  --namespace cert-manager --create-namespace \
  --set crds.enabled=true
```

---

## 6. 部署 GlitchTip on AKS

### 建立 Kubernetes Secret

```bash
# 產生 SECRET_KEY
SECRET_KEY=$(python3 -c "import secrets; print(secrets.token_hex(50))")

kubectl create secret generic glitchtip-secrets \
  --namespace monitoring \
  --from-literal=secret-key="$SECRET_KEY" \
  --from-literal=database-url="postgresql://glitchtip:PASSWORD@your-pg-host/glitchtip" \
  --from-literal=redis-url="rediss://:PASSWORD@your-redis-host:6380/0"
```

### Deployment YAML

```yaml
# glitchtip-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: glitchtip-web
  namespace: monitoring
spec:
  replicas: 2
  selector:
    matchLabels:
      app: glitchtip-web
  template:
    metadata:
      labels:
        app: glitchtip-web
    spec:
      containers:
        - name: glitchtip
          image: glitchtip/glitchtip:latest
          ports:
            - containerPort: 8000
          env:
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: glitchtip-secrets
                  key: database-url
            - name: REDIS_URL
              valueFrom:
                secretKeyRef:
                  name: glitchtip-secrets
                  key: redis-url
            - name: SECRET_KEY
              valueFrom:
                secretKeyRef:
                  name: glitchtip-secrets
                  key: secret-key
            - name: GLITCHTIP_DOMAIN
              value: "https://glitchtip.your-domain.com"
            - name: DEFAULT_FROM_EMAIL
              value: "sentry@your-domain.com"
            - name: EMAIL_URL
              value: "smtp://user:pass@smtp.your-domain.com:587"
          resources:
            requests:
              cpu: 250m
              memory: 512Mi
            limits:
              cpu: 1000m
              memory: 1Gi
          readinessProbe:
            httpGet:
              path: /api/0/auth/
              port: 8000
            initialDelaySeconds: 30
            periodSeconds: 10
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: glitchtip-worker
  namespace: monitoring
spec:
  replicas: 1
  selector:
    matchLabels:
      app: glitchtip-worker
  template:
    metadata:
      labels:
        app: glitchtip-worker
    spec:
      containers:
        - name: glitchtip-worker
          image: glitchtip/glitchtip:latest
          command: ["./bin/run-celery-with-beat.sh"]
          env:
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: glitchtip-secrets
                  key: database-url
            - name: REDIS_URL
              valueFrom:
                secretKeyRef:
                  name: glitchtip-secrets
                  key: redis-url
            - name: SECRET_KEY
              valueFrom:
                secretKeyRef:
                  name: glitchtip-secrets
                  key: secret-key
          resources:
            requests:
              cpu: 250m
              memory: 512Mi
---
# DB Migration Job（每次升級後執行）
apiVersion: batch/v1
kind: Job
metadata:
  name: glitchtip-migrate
  namespace: monitoring
spec:
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: migrate
          image: glitchtip/glitchtip:latest
          command: ["./manage.py", "migrate"]
          env:
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: glitchtip-secrets
                  key: database-url
            - name: SECRET_KEY
              valueFrom:
                secretKeyRef:
                  name: glitchtip-secrets
                  key: secret-key
---
apiVersion: v1
kind: Service
metadata:
  name: glitchtip-web
  namespace: monitoring
spec:
  selector:
    app: glitchtip-web
  ports:
    - port: 8000
      targetPort: 8000
```

```bash
kubectl apply -f glitchtip-deployment.yaml

# 建立管理員帳號
kubectl exec -n monitoring deploy/glitchtip-web -- \
  ./manage.py createsuperuser --email admin@your-domain.com
```

---

## 7. 設定 Ingress 與 TLS

```yaml
# glitchtip-ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: glitchtip
  namespace: monitoring
  annotations:
    nginx.ingress.kubernetes.io/proxy-body-size: "50m"
    cert-manager.io/cluster-issuer: letsencrypt-prod
spec:
  ingressClassName: nginx
  tls:
    - hosts:
        - glitchtip.your-domain.com
      secretName: glitchtip-tls
  rules:
    - host: glitchtip.your-domain.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: glitchtip-web
                port:
                  number: 8000
```

```bash
kubectl apply -f glitchtip-ingress.yaml
```

---

## 8. PostgreSQL 與 Redis（Azure 託管服務）

推薦使用 Azure 託管服務，降低自行管理資料庫的負擔：

### Azure Database for PostgreSQL Flexible Server

```bash
az postgres flexible-server create \
  --resource-group your-rg \
  --name glitchtip-pg \
  --admin-user glitchtip \
  --admin-password "YOUR_PASSWORD" \
  --sku-name Standard_B1ms \
  --tier Burstable \
  --version 16 \
  --database-name glitchtip

# 開放 AKS 存取
az postgres flexible-server firewall-rule create \
  --resource-group your-rg \
  --name glitchtip-pg \
  --rule-name allow-aks \
  --start-ip-address <AKS_OUTBOUND_IP> \
  --end-ip-address <AKS_OUTBOUND_IP>
```

**連線字串格式：**
```
postgresql://glitchtip:PASSWORD@glitchtip-pg.postgres.database.azure.com/glitchtip?sslmode=require
```

### Azure Cache for Redis

```bash
az redis create \
  --resource-group your-rg \
  --name glitchtip-redis \
  --sku Basic \
  --vm-size C0
```

**連線字串格式：**
```
rediss://:PASSWORD@glitchtip-redis.redis.cache.windows.net:6380/0
```

---

## 9. 備份策略

| 資料 | 備份方式 | 建議頻率 |
|---|---|---|
| PostgreSQL | Azure Database 自動備份 | 每日（預設保留 7 天） |
| 上傳檔案 | Azure Blob Storage + PVC | 視需求 |
| GlitchTip 設定 | kubectl export + GitOps | 每次變更 |

---

## 10. DSN 發放流程（給前端）

1. 管理員登入 `https://glitchtip.your-domain.com`
2. **Organizations** → 選擇 Org → **Projects** → **Create Project**
   - Platform：JavaScript
   - Project Name：對應的前端專案名稱
3. 進入 Project → **Settings** → **Client Keys (DSN)**
4. 複製 DSN，格式：`https://KEY@glitchtip.your-domain.com/PROJECT_ID`
5. 將 DSN 存入 **Azure Key Vault** 或 **CI/CD Secret**
6. 通知前端工程師，透過 CI/CD 注入，**不透過 Slack 或 email 明文傳遞**

### 設定 Allowed Domains（限制 DSN 使用範圍）

Project Settings → Client Keys → 點選 Key → **Restrict Origins**

```
https://your-frontend-domain.com
https://staging.your-frontend-domain.com
```

---

## 11. CI/CD Source Maps 上傳

Source maps 讓 Dashboard 的 stack trace 顯示原始碼行數（而非 minified 亂碼）。

### GitHub Actions 範例

```yaml
# .github/workflows/deploy.yml
jobs:
  build-and-deploy:
    steps:
      - uses: actions/checkout@v4

      - name: Build
        run: npm run build
        env:
          VITE_SENTRY_DSN: ${{ secrets.SENTRY_DSN }}
          VITE_ENV: production
          VITE_APP_VERSION: ${{ github.sha }}

      - name: Upload Source Maps to GlitchTip
        run: |
          # 使用 sentry-cli 上傳（與 GlitchTip 相容）
          npx @sentry/cli releases \
            --url https://glitchtip.your-domain.com \
            --auth-token ${{ secrets.SENTRY_AUTH_TOKEN }} \
            --org your-org \
            --project your-project \
            new "${{ github.sha }}"

          npx @sentry/cli releases \
            --url https://glitchtip.your-domain.com \
            --auth-token ${{ secrets.SENTRY_AUTH_TOKEN }} \
            --org your-org \
            --project your-project \
            files "${{ github.sha }}" \
            upload-sourcemaps ./dist/assets \
            --url-prefix '~/assets'

      - name: Remove source maps before deploying to nginx
        run: find ./dist -name "*.map" -delete

      - name: Deploy to AKS
        run: # ... your deployment steps
```

> ⚠️ **重要：** Source maps 上傳到 GlitchTip 後，**要從 nginx 靜態目錄中刪除**，避免使用者直接下載原始碼。

---

## 12. 監控與告警

### GlitchTip 內建告警

Project Settings → **Alerts** → 可設定：
- 新 Issue 時發送通知
- Issue 發生次數超過閾值時告警
- 支援通知渠道：Email、Slack Webhook、Discord

### 建議監控 GlitchTip 本身的健康狀態

```yaml
# Prometheus ServiceMonitor（如果有安裝 kube-prometheus-stack）
apiVersion: monitoring.coreos.com/v1
kind: ProbeList
metadata:
  name: glitchtip-healthcheck
  namespace: monitoring
spec:
  jobName: glitchtip
  targets:
    staticConfig:
      static:
        - https://glitchtip.your-domain.com/api/0/auth/
```

---

## 13. 升級維護

```bash
# 1. 確認新版本
# https://gitlab.com/glitchtip/glitchtip/-/releases

# 2. 更新 image tag（建議 pin 到特定版本，不要用 latest）
kubectl set image deployment/glitchtip-web \
  glitchtip=glitchtip/glitchtip:v4.x.x \
  -n monitoring

kubectl set image deployment/glitchtip-worker \
  glitchtip-worker=glitchtip/glitchtip:v4.x.x \
  -n monitoring

# 3. 執行 DB migration
kubectl delete job glitchtip-migrate -n monitoring --ignore-not-found
kubectl apply -f glitchtip-migrate-job.yaml

# 4. 確認 Pod 正常運行
kubectl rollout status deployment/glitchtip-web -n monitoring
```

---

## 附錄：快速 Checklist

### 初次部署
- [ ] 建立 `monitoring` namespace
- [ ] 設定 Azure Database for PostgreSQL
- [ ] 設定 Azure Cache for Redis
- [ ] 建立 `glitchtip-secrets` Secret
- [ ] 部署 glitchtip-web、glitchtip-worker
- [ ] 執行 DB Migration Job
- [ ] 建立管理員帳號
- [ ] 設定 Ingress + TLS
- [ ] 設定 Allowed Domains
- [ ] 測試：前端送出一筆錯誤，確認 Dashboard 收到

### 每次版本升級
- [ ] 備份 PostgreSQL
- [ ] 更新 Deployment image tag
- [ ] 執行 Migration Job
- [ ] 確認 rollout 成功
