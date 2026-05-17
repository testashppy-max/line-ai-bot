@echo off
rem ============================================================
rem LINE Hybrid Bot - Chrome Remote Debugging for WSL2
rem 
rem 使用方式：
rem 1. 在 Windows 執行這個 .bat 檔
rem 2. 確認 curl http://172.31.64.1:9222/json 有回應
rem 3. WSL2 端的 browser_oa.js 就會接管這個 Chrome session
rem ============================================================

echo Starting Chrome with remote debugging for WSL2...
echo.

rem 啟動 Chrome（使用現有 profile，不建立新 profile）
rem 先確保沒有其他 Chrome 在跑
taskkill /F /IM chrome.exe 2>nul

start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" ^
    --remote-debugging-port=9333 ^
    --user-data-dir="C:\Users\testa\AppData\Local\Google\Chrome\User Data" ^
    --profile-directory="Default" ^
    "https://manager.line.biz/account"

echo.
echo Chrome started with remote debugging on port 9333
echo WSL2 CDP 端點: http://172.31.64.1:9333
echo.
echo Press Ctrl+C to stop, or close this window.
pause
