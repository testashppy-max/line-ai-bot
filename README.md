# LINE AI Bot - Pure Messaging API

正式部署於 Render.com，無需 Playwright/Chrome/Windows Agent。

## 架構

```
LINE User
  → LINE Platform (HTTPS webhook)
  → Render: https://<service>.onrender.com/webhook
  → Worker (AI Router)
    ├─ chat        → replyMessage
    ├─ image       → loading → pushMessage (image)
    ├─ news/sports/finance/weather → local cache → replyMessage
    └─ deep_search → pushMessage
```

## 部署步驟

### 1. 推送 GitHub

```bash
cd /home/testa/line-hybrid-bot
git remote add origin https://github.com/<username>/line-ai-bot.git
git push -u origin main
```

### 2. Render 建立服務

1. 登入 https://render.com
2. Dashboard → New → Static Site（選 Web Service）
3. 連接 GitHub repo：`line-ai-bot`
4. 設定：
   - **Name**: `line-ai-bot-bot`（或自己選）
   - **Region**: Oregon
   - **Branch**: `main`
   - **Root Directory**: (留空)
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `node src/index.js`
   - **Plan**: Free

### 3. 設定 Environment Variables

在 Render Dashboard → Environment 分頁加入：

| Key | Value |
|-----|-------|
| `LINE_CHANNEL_ID` | `2010093243` |
| `LINE_CHANNEL_SECRET` | （你的 LINE Channel Secret） |
| `LINE_ACCESS_TOKEN` | （你的 LINE Access Token） |
| `AI_BASE_URL` | `https://milukey.cn/v1` |
| `AI_API_KEY` | （你的 MiniMax API Key） |
| `AI_MODEL` | `MiniMax-M2.7` |
| `TAVILY_API_KEY` | （可選，深度搜尋用） |

### 4. 開機

Deploy → Manual Deploy → Deploy latest

### 5. 確認 Health

```
https://<service>.onrender.com/health
```

### 6. 更新 LINE Console Webhook URL

```
https://<service>.onrender.com/webhook
```

Verify → Success

### 7. 關閉 Echo（LINE Developer Console）

Settings → Messaging API → Auto-reply → Disable

---

## Keep Alive（免費版不休眠）

Render 免費版 15 分鐘無流量會休眠。處理方式：

### 方案 A：外部 cron 每 5 分鐘 ping（推薦）

用戶或其他伺服器幫你 ping：

```bash
# 每 5 分鐘 GET /ping
curl https://<service>.onrender.com/ping
```

### 方案 B：UptimeRobot 監控

1. 註冊 https://uptimerobot.com
2. 新增 Monitor → HTTPS(s)
3. URL: `https://<service>.onrender.com/ping`
4. Interval: 5 minutes

### 方案 C：Render 付費版

Render Plus Plan（$7/月）永不休眠。

---

## LINE Messaging API 功能

| 功能 | 方法 | 說明 |
|------|------|------|
| 一般聊天回覆 | replyMessage | 低延遲，replyToken |
| 圖片生成 | pushMessage + Image | loading 動畫後發送 |
| Loading 動畫 | POST /v2/bot/chat/loading/start | 思考中顯示... |
| 新聞/體育/財經 | 查本地 cache → replyMessage | 每 10 分鐘更新 |
| 天氣 | 查本地 cache → replyMessage | wttr.in 資料 |
| 深度搜尋 | pushMessage | Tavily API（可選） |

## 目錄結構

```
src/
├── index.js       # 主程式（啟動 scheduler + worker + webhook）
├── webhook.js     # LINE Webhook Server
├── worker.js      # AI Router
├── queue.js       # 訊息佇列（JSON 檔案）
├── cache.js       # SQLite 本地知識庫
├── scheduler.js   # 每 10 分鐘更新 cache
├── loading.js     # LINE Loading Animation API
├── replyToken.js  # replyMessage 工具
├── pushMessage.js # pushMessage 工具
└── users.js       # SQLite 用戶資料庫

data/
├── queue.json      # 訊息佇列
├── processed.json  # 已處理訊息記錄
├── cache.db        # 知識快取（SQLite）
└── users.db        # 用戶資料（SQLite）

.render/
└── render.yaml     # Render 部署設定
```

## 本地測試

```bash
npm install
npm start
# 另一終端：
curl -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -d '{"events":[]}'
```

## 問題排查

- Health 404 → webhook server 未正常啟動，檢查 `npm install` 和 logs
- LINE 無回覆 → LINE Console Webhook URL 設錯或未 Verify
- 429 Error → replyToken 過期，改用 pushMessage fallback
- AI 無回應 → 檢查 AI_BASE_URL 和 AI_API_KEY 是否正確