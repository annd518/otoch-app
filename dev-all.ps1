# OTOCH: start everything for local development, each in its own window.
#   1. Cloudflare tunnel (QPay sandbox callback) -> writes its https URL to server\.env PUBLIC_BASE_URL
#   2. API (embedded PostgreSQL + server)  http://localhost:8000
#   3. Admin web                          http://localhost:3000/dashboard/admin
#   4. Customer app (Expo)                port 8081
#   5. Nurse app (Expo)                   port 8082
# Run:  powershell -ExecutionPolicy Bypass -File .\dev-all.ps1
# Close a window to stop that part.

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$envFile = Join-Path $root "server\.env"

function Start-Window($title, $dir, $command) {
    if (-not (Test-Path (Join-Path $dir "node_modules"))) {
        Write-Host "${title}: node_modules alga. Neg udaa: cd `"$dir`"; npm.cmd install" -ForegroundColor Yellow
        return
    }
    $cmd = "`$host.UI.RawUI.WindowTitle = '$title'; Set-Location '$dir'; $command"
    Start-Process powershell -ArgumentList @("-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $cmd)
}

# 1. Tunnel: a new https address every start, so PUBLIC_BASE_URL is rewritten
$cloudflared = "C:\Program Files (x86)\cloudflared\cloudflared.exe"
if ((Test-Path $cloudflared) -and (Test-Path $envFile)) {
    $log = Join-Path $env:TEMP "otoch-cloudflared.log"
    Remove-Item $log -ErrorAction SilentlyContinue
    Start-Process $cloudflared -ArgumentList @("tunnel", "--url", "http://localhost:8000", "--logfile", $log)
    $url = $null
    for ($i = 0; $i -lt 60 -and -not $url; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-Path $log) {
            $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
            if ($m) { $url = $m.Matches[0].Value }
        }
    }
    if ($url) {
        $text = [System.IO.File]::ReadAllText($envFile)
        $nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
        if ($text -match '(?m)^PUBLIC_BASE_URL=.*$') {
            $text = [regex]::Replace($text, '(?m)^PUBLIC_BASE_URL=.*$', "PUBLIC_BASE_URL=$url")
        } else {
            if (-not $text.EndsWith($nl)) { $text += $nl }
            $text += "PUBLIC_BASE_URL=$url$nl"
        }
        # UTF-8 without BOM: a BOM would break the first key for dotenv
        [System.IO.File]::WriteAllText($envFile, $text, (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "Tunnel: $url (server\.env PUBLIC_BASE_URL)" -ForegroundColor Green
    } else {
        Write-Host "Tunnel hayag olsongui. QPay callback ajillahgui; tolbor shalgalt ajillana." -ForegroundColor Yellow
    }
} else {
    Write-Host "cloudflared esvel server\.env alga: tunnelgui ehelne." -ForegroundColor Yellow
}

# 2-5. API first; the rest connect to it
Start-Window "OTOCH API :8000"        (Join-Path $root "server")    "npm.cmd run dev:local"
Start-Window "OTOCH admin web :3000"  (Join-Path $root "wclient")   "npm.cmd run dev"
Start-Window "OTOCH customer app"     (Join-Path $root "App")       "npx.cmd expo start -c"
Start-Window "OTOCH nurse app"        (Join-Path $root "nurse-app") "npx.cmd expo start -c --port 8082"

# open the admin panel once the web server had time to start
Start-Sleep -Seconds 15
Start-Process "http://localhost:3000/dashboard/admin"
