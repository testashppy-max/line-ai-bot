# LINE Hybrid Bot - WSL2 AI + Windows Playwright 架構

## 架構說明

```
┌─────────────────────────────────────────────────────────┐
│  WSL2（左邊）                                            │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐              │
│  │ Webhook  │→ │ AI Worker│→ │ Queue    │              │
│  │ Server   │  │ (MiniMax)│  │          │              │
│  └────┬─────┘  └────┬─────┘  └──────────┘              │
│       │             │                                   │
│       │  HTTP POST   │                                   │
│       └──────────────┴──────────→  http://172.31.64.1:7788 │
└─────────────────────────────────────────────────────────┘
                                        │
                                        ▼
┌─────────────────────────────────────────────────────────┐
│  Windows（右邊）                                          │
│  ┌──────────────────────────────────┐                  │
│  │  Node.js Windows Agent (port 7788)│                  │
│  │  + Playwright + Chrome CDP       │                  │
│  │  → 操作 LINE OA Manager           │                  │
│  └──────────────────────────────────┘                  │
│                         │                              │
│                         │ CDP localhost:9333           │
│                         ▼                              │
│              ┌─────────────────────┐                   │
│              │ Chrome (已登入狀態)  │                   │
│              └─────────────────────┘                   │
└─────────────────────────────────────────────────────────┘
```

**為什麼這樣做？**
- WSL2 → Windows CDP TCP 被 Hyper-V 防火牆阻擋，繞過方式：WSL2 透過 HTTP 叫 Windows Agent
- LINE reply API 的 reply_token 只能用一次且有效期短 → 適合快速回覆「思考中...」
- LINE push API 每月限 500 條 → 用 OA Manager 後台發送不受此限制

---

## 資料夾結構

```
line-hybrid-bot/
├── src/
│   ├── index.js          # 主程式（啟動 Webhook + Worker）
│   ├── webhook.js        # LINE Webhook 接收伺服器
│   ├── queue.js          # 訊息佇列
│   ├── browser_oa.js     # HTTP client → Windows Agent
│   └── worker.js         # AI Worker（取佇列 → AI → 發送）
├── windows-agent/         # Windows 端（Node.js + Playwright）
│   ├── server.js         # HTTP API server (port 7788)
│   ├── browser.js        # Playwright + Chrome CDP 控制
│   └── package.json
├── data/                  # 佇列資料
├── .env                   # 設定
└── package.json
```

---

## 啟動流程（順序很重要）

### Step 1：確認 Chrome 已用 remote-debugging-port 啟動

在 **Windows** 開 PowerShell 或 CMD：

```cmd
# 確認 Chrome 在 port 9333 執行中
curl http://localhost:9333/json/version
```

如果沒有執行，用這個指令啟動（或者用 `start_chrome_for_wsl2.bat`）：

```cmd
start chrome --remote-debugging-port=9333
```

### Step 2：啟動 Windows Agent

在 **Windows** 的 `line-hybrid-bot/windows-agent/` 目錄：

```cmd
cd line-hybrid-bot\windows-agent
npm install
npm start
```

看到這個就是啟動成功：
```
║   Listening: http://0.0.0.0:7788             ║
║     POST /send   → send LINE message          ║
```

### Step 3：測試 Windows Agent（可選）

在 **Windows** 測試 health endpoint：
```cmd
curl http://localhost:7788/health
```

### Step 4：啟動 WSL2 Webhook + Worker

在 **WSL2** 終端機：

```bash
cd /home/testa/line-hybrid-bot

# 終端機 1：Cloudflare Tunnel
cloudflared tunnel --url http://localhost:3000

# 終端機 2：Bot 本體
npm start
```

### Step 5：設定 LINE Webhook URL

1. 前往 https://developers.line.biz/console/
2. Messaging API → Webhook URL：
   ```
   https://xxx.cloudflared.net/webhook
   ```
3. 點「Verify」確認

---

## Windows Agent API

| Method | Path | 說明 |
|--------|------|------|
| POST | `/send` | 發送訊息到 LINE OA Manager |
| GET | `/health` | 健康檢查 |
| GET | `/status` | Agent 狀態 |

`POST /send` 請求格式：
```json
{
  "userId": "U123...",
  "userName": "小明",
  "messageText": "你好，請幫我查詢..."
}
```

---

## 第一次設定（需要登入 OA Manager）

Windows Agent 啟動後，會自動嘗試用 `.env` 裡的 `OA_EMAIL` / `OA_PASSWORD` 登入。

如果需要手動登入：
1. 用 Chrome 開 `https://manager.line.biz/account`
2. 登入你的 LINE OA 帳號
3. 保持登入狀態，Agent 就可以使用同一個 Chrome session

---

## 重要設定參數（.env）

| 參數 | 說明 | 預設值 |
|------|------|--------|
| `WINDOWS_AGENT_HOST` | Windows IP（從 WSL2 可達） | 172.31.64.1 |
| `WINDOWS_AGENT_PORT` | Windows Agent HTTP port | 7788 |
| `BETWEEN_MESSAGE_DELAY` | 兩條訊息間隔（毫秒） | 500 |
| `QUEUE_FILE` | 佇列檔案位置 | data/queue.json |

---

## 常見問題

**Q: WSL2 無法連到 Windows Agent (172.31.64.1:7788)？**
A: 確認 Windows 防火牆允許 7788  inbound，或暫時關閉測試：
```powershell
netsh advfirewall firewall add rule name="LINE Agent" dir=in action=allow protocol=tcp localport=7788
```

**Q: Agent 噴 `login failed`？**
A: 檢查 `.env` 的 `OA_EMAIL` / `OA_PASSWORD` 是否正確。

**Q: 想看 Agent 收到什麼指令？**
A: Agent console 會 log 所有請求，也可以在 Windows 開 `curl localhost:7788/status` 查看。

**Q: Chrome 被偵測為自動化？**
A: Windows Agent 用的 Playwright 接管已登入的 Chrome，LINE 無法簡單偵測。降低打字速度（調高 `browser.js` 裡的 `MIN/MAX` delay）可進一步減少風險。
