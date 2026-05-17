# LINE OA Manager Login Script
# Run via: powershell -ExecutionPolicy Bypass -File line_oa_login.ps1

$ErrorActionPreference = "Stop"

$CDP_URL = "http://localhost:9333/json"
$LOGIN_URL = "https://account.line.biz/"
$EMAIL = "testashppy@gmail.com"
$PASSWORD = "A24586423a@"

function Get-CdpPage {
    $response = Invoke-RestMethod -Uri $CDP_URL -TimeoutSec 5
    return $response | Where-Object { $_.type -eq "page" } | Select-Object -First 1
}

function Send-CdpCommand {
    param($PageId, $Method, $Params = @{})

    $id = Get-Random
    $body = @{
        id = $id
        method = $Method
        params = $Params
    } | ConvertTo-Json -Compress

    $wsUrl = "ws://localhost:9333/devtools/page/$PageId"
    $ws = New-Object System.Net.WebSockets.ClientWebSocket
    $ct = [Threading.CancellationToken]::None
    $ws.ConnectAsync($wsUrl, $ct).Wait()

    $cmdBytes = [System.Text.Encoding]::UTF8.GetBytes($body)
    $ws.SendAsync([ArraySegment[byte]]$cmdBytes, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $ct).Wait()

    $buf = [byte[]]::new(32768)
    $end = (Get-Date).AddSeconds(10)
    $result = ""
    while ($ws.State -eq "Open" -and (Get-Date) -lt $end) {
        $r = $ws.ReceiveAsync([ArraySegment[byte]]$buf, $ct)
        if ($r.Wait(500) -and $r.Result.Count -gt 0) {
            $result += [System.Text.Encoding]::UTF8.GetString($buf, 0, $r.Result.Count)
            break
        }
    }
    $ws.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, "", $ct).Wait()
    return $result | ConvertFrom-Json
}

Write-Host "Connecting to Chrome..."
$page = Get-CdpPage
if (-not $page) {
    Write-Host "ERROR: No Chrome page found. Make sure Chrome is running with --remote-debugging-port=9333"
    exit 1
}

$pageId = $page.id
Write-Host "Found page: $($page.title) (ID: $pageId)"

Write-Host "Navigating to $LOGIN_URL..."
$result = Send-CdpCommand -PageId $pageId -Method "Page.navigate" -Params @{ url = $LOGIN_URL }
Write-Host "Navigate result: $($result | ConvertTo-Json -Compress)"

Start-Sleep -Seconds 3

# Check URL after navigation
$newPage = Get-CdpPage
Write-Host "Current URL: $($newPage.url)"

Write-Host "Done."
