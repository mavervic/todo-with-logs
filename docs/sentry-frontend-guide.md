# Sentry 前端整合說明書

> 適用對象：前端工程師  
> 技術棧：React + Vite  
> 版本：@sentry/react ^8

---

## 目錄

1. [什麼是 Sentry？](#1-什麼是-sentry)
2. [Free Tier vs Self-hosted 選擇建議](#2-free-tier-vs-self-hosted-選擇建議)
3. [安裝與初始化](#3-安裝與初始化)
4. [Error Boundary 設定](#4-error-boundary-設定)
5. [手動捕捉錯誤](#5-手動捕捉錯誤)
6. [效能監控（Tracing）](#6-效能監控tracing)
7. [Session Replay](#7-session-replay)
8. [環境變數管理](#8-環境變數管理)
9. [Source Maps（讓錯誤可讀）](#9-source-maps讓錯誤可讀)
10. [測試串接是否成功](#10-測試串接是否成功)
11. [常見問題](#11-常見問題)

---

## 1. 什麼是 Sentry？

Sentry 是一套**前端錯誤監控平台**，當使用者瀏覽器發生 JavaScript 錯誤時，會自動將錯誤資訊（stack trace、使用者操作紀錄、裝置資訊）回報到 Sentry Dashboard，讓工程師不需要等使用者回報就能發現問題。

```
使用者瀏覽器發生錯誤
        ↓
@sentry/react SDK 攔截
        ↓
回報到 Sentry / GlitchTip 伺服器
        ↓
工程師在 Dashboard 看到 Issue + Stack Trace
```

**核心功能：**
| 功能 | 說明 |
|---|---|
| Error Monitoring | 自動捕捉未處理的 JS 錯誤 |
| Performance Tracing | 監控頁面載入、API 呼叫時間 |
| Session Replay | 錯誤發生前的使用者操作錄影重播 |
| Breadcrumbs | 錯誤發生前的點擊、導航、console 紀錄 |
| Source Maps | 將 minified 錯誤對應回原始碼行數 |

---

## 2. Free Tier vs Self-hosted 選擇建議

| 項目 | Sentry.io Free Tier | Self-hosted (GlitchTip on AKS) |
|---|---|---|
| 費用 | 免費（5,000 errors/月） | 免費軟體，需負擔 AKS 運算資源 |
| 維護 | ✅ 零維護 | ⚠️ 需 Infra 團隊維護 |
| 資料位置 | Sentry 美國伺服器 | ✅ 自有 Azure 環境 |
| 資料量限制 | 5k errors/月（超過需付費） | ✅ 無限制 |
| GDPR / 資料主權 | ⚠️ 資料在境外 | ✅ 完全掌控 |
| 設定複雜度 | ✅ 簡單，申請帳號即用 | ⚠️ 需 Infra 協助部署 |
| 適合場景 | 小型專案、PoC、新創初期 | 企業產品、有個資需求、大流量 |

**建議：** 有 Azure AKS 的情況下，推薦 **Self-hosted（GlitchTip）**，資料完全在自己的環境，且不受每月 error 額度限制。

---

## 3. 安裝與初始化

### 安裝

```bash
npm install @sentry/react
```

### 初始化（`src/main.jsx` 或 `src/main.tsx`）

```jsx
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import * as Sentry from '@sentry/react'
import App from './App.jsx'

Sentry.init({
  // DSN 由 Infra 提供，存放在環境變數
  dsn: import.meta.env.VITE_SENTRY_DSN || '',

  // 當 DSN 未設定時自動停用（本機開發不送資料）
  enabled: !!import.meta.env.VITE_SENTRY_DSN,

  // 環境標籤：會顯示在 Dashboard，方便區分 staging / production
  environment: import.meta.env.VITE_ENV || 'development',

  // 版本號：方便追蹤哪個 release 引入了 bug
  release: import.meta.env.VITE_APP_VERSION,

  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({
      sessionSampleRate: 0.1,  // 10% 的正常 session 會錄製
      errorSampleRate: 1.0,    // 100% 的錯誤 session 會錄製
    }),
  ],

  // 效能監控取樣率（0.0 ~ 1.0）
  // production 建議 0.1~0.2，staging 可設 1.0
  tracesSampleRate: 0.2,
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
```

---

## 4. Error Boundary 設定

Error Boundary 可以在 React 元件 render 崩潰時，顯示 fallback UI 而非白畫面，並自動將錯誤回報給 Sentry。

```jsx
// src/main.jsx
import * as Sentry from '@sentry/react'

function ErrorFallback({ error, resetError }) {
  return (
    <div style={{ padding: '2rem', textAlign: 'center' }}>
      <h2>頁面發生錯誤</h2>
      <p>我們已收到通知，正在處理中。</p>
      <button onClick={resetError}>重新載入</button>
    </div>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Sentry.ErrorBoundary
      fallback={({ error, resetError }) => (
        <ErrorFallback error={error} resetError={resetError} />
      )}
      showDialog  // 顯示 Sentry 的使用者回饋視窗
    >
      <App />
    </Sentry.ErrorBoundary>
  </StrictMode>,
)
```

> **注意：** `showDialog` 會跳出 Sentry 官方的「告訴我們發生了什麼」表單。  
> 如果是 self-hosted GlitchTip，可移除此選項（GlitchTip 不支援此功能）。

---

## 5. 手動捕捉錯誤

### 捕捉例外

```js
import * as Sentry from '@sentry/react'

async function fetchTodos() {
  try {
    const res = await fetch('/api/todos')
    if (!res.ok) throw new Error(`API error: ${res.status}`)
    return res.json()
  } catch (err) {
    // 手動回報，並附加額外資訊
    Sentry.captureException(err, {
      tags: { feature: 'todo-list' },
      extra: { endpoint: '/api/todos' },
    })
    throw err
  }
}
```

### 捕捉自訂訊息

```js
// 記錄非錯誤的重要事件（例如：使用者操作異常）
Sentry.captureMessage('使用者嘗試刪除不存在的 Todo', 'warning')
```

### 附加使用者資訊

```js
// 登入後呼叫，讓 Dashboard 顯示是哪位使用者遇到錯誤
Sentry.setUser({
  id: user.id,
  email: user.email,
  username: user.name,
})

// 登出時清除
Sentry.setUser(null)
```

---

## 6. 效能監控（Tracing）

```jsx
import * as Sentry from '@sentry/react'
import { useEffect } from 'react'

function TodoList() {
  useEffect(() => {
    // 手動建立 transaction span
    const span = Sentry.startInactiveSpan({ name: 'load-todos' })

    fetch('/api/todos')
      .then(res => res.json())
      .then(data => {
        setTodos(data)
        span.end()
      })

    return () => span.end()
  }, [])
}
```

---

## 7. Session Replay

Session Replay 會在錯誤發生時保留使用者的操作影片（DOM 重播，非真實錄影）。

預設設定（`replayIntegration`）已包含在初始化中。

**隱私保護注意事項：**
```js
Sentry.replayIntegration({
  maskAllText: true,        // 遮蔽所有文字（建議 production 開啟）
  blockAllMedia: true,      // 阻止圖片/影片被錄製
  maskAllInputs: true,      // 遮蔽所有 input 欄位
})
```

---

## 8. 環境變數管理

在專案根目錄建立以下檔案：

```
.env.development      ← 本機開發（不填 DSN，Sentry 自動停用）
.env.staging          ← Staging 環境
.env.production       ← Production 環境
```

**`.env.production` 範例：**
```env
VITE_SENTRY_DSN=http://your-key@your-glitchtip-domain/project-id
VITE_ENV=production
VITE_APP_VERSION=1.0.0
```

> ⚠️ **絕對不要** 將 `.env.production` commit 進 git。  
> DSN 應由 CI/CD pipeline（Azure DevOps / GitHub Actions）在 build 時注入。

**CI/CD 注入方式（GitHub Actions 範例）：**
```yaml
- name: Build
  run: npm run build
  env:
    VITE_SENTRY_DSN: ${{ secrets.SENTRY_DSN }}
    VITE_ENV: production
    VITE_APP_VERSION: ${{ github.sha }}
```

---

## 9. Source Maps（讓錯誤可讀）

沒有 source maps，Dashboard 看到的 stack trace 會是 minified 的亂碼。

**`vite.config.js`：**
```js
export default defineConfig({
  plugins: [react()],
  build: {
    sourcemap: true,  // 產生 .map 檔案
  },
})
```

> Source map 檔案（`.map`）**不應該部署到 nginx**，它們只需要上傳到 Sentry/GlitchTip。  
> Infra 團隊會在 CI/CD pipeline 中處理上傳流程。

---

## 10. 測試串接是否成功

在任何環境都可以用 URL 參數觸發測試按鈕：

```
http://your-app-domain/?test_error=1
```

點擊 **💥 Throw test error** → 確認 GlitchTip Dashboard 出現新的 Issue。

或用程式碼直接觸發：
```js
// 在 DevTools Console 執行
Sentry.captureException(new Error('手動測試串接'))
```

---

## 11. 常見問題

**Q：本機開發會不會一直送錯誤到 Sentry？**  
A：不會。`enabled: !!import.meta.env.VITE_SENTRY_DSN` 這行確保 DSN 未設定時 SDK 完全停用。本機的 `.env.development` 不填 DSN 即可。

**Q：DSN 出現在前端 JS 裡安全嗎？**  
A：DSN 設計上就是公開的，但要在 GlitchTip/Sentry 的 Project Settings 中設定 **Allowed Domains**，限制只有你的網域才能使用這個 DSN 送出資料。

**Q：錯誤太多，Dashboard 很雜怎麼辦？**  
A：可以用 `beforeSend` 過濾：
```js
Sentry.init({
  beforeSend(event) {
    // 忽略網路錯誤
    if (event.exception?.values?.[0]?.type === 'NetworkError') return null
    return event
  },
})
```
