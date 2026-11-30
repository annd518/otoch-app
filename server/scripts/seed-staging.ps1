# One-off: fill the STAGING database (Neon) with synthetic data so the apps can be tested.
#   cd D:\hulgai\Pariwar-Care-\server
#   powershell -ExecutionPolicy Bypass -File scripts\seed-staging.ps1
# Asks for the Neon connection string, an admin password and the tester phone numbers.
# Nothing is written to disk or printed; the variables are cleared at the end.
# Safe to run again: every step is an upsert or an idempotent import.
$ErrorActionPreference = "Continue"
Set-Location (Split-Path $PSScriptRoot -Parent)

function Read-Secret([string]$prompt) {
  $s = Read-Host -AsSecureString $prompt
  return [Net.NetworkCredential]::new("", $s).Password
}
function Invoke-Step([string]$title, [scriptblock]$body) {
  Write-Host ""
  Write-Host "== $title" -ForegroundColor Cyan
  & $body
  if ($LASTEXITCODE -ne 0) { throw "$title failed (exit $LASTEXITCODE)" }
}

try {
  $url = Read-Secret "Neon DATABASE_URL (Connect, pooling OFF)"
  if ($url -notmatch '^postgres(ql)?://' -or $url -match 'localhost|127\.0\.0\.1') { throw "Not a remote Postgres URL" }
  if ($url -match '-pooler\.') { throw "Pooled URL: turn Connection pooling OFF in Neon and copy again" }
  $env:DATABASE_URL = $url -replace '&channel_binding=require', ''
  Remove-Variable url
  # Fixtures only (no demo users with the published Demo123! password)
  $env:NODE_ENV = "production"
  $env:ALLOW_FIXTURE_DATA = "true"

  $adminEmail = Read-Host "Admin email (staff web login)"
  $adminName = Read-Host "Admin name"
  $env:ADMIN_PASSWORD = Read-Secret "Admin password (12+ characters)"
  $nursePhone = Read-Host "Tester NURSE phone (+976XXXXXXXX)"
  $nurseName = Read-Host "Tester nurse name"

  Invoke-Step "1/4 Service catalog + red-flag questions (fixtures)" { npx.cmd prisma db seed }
  Invoke-Step "2/4 Service zone: Ulaanbaatar (staging)" {
    npm.cmd run --silent content:import -- content/staging/availability-staging.json --apply
  }
  Invoke-Step "3/4 Admin account" { npm.cmd run --silent admin:provision -- $adminEmail $adminName --role SUPER_ADMIN }
  Invoke-Step "4/4 Verified tester nurse" {
    npm.cmd run --silent nurse:provision -- $nursePhone $nurseName --verified --license STAGING-0001 `
      --expires 2027-12-31 --skills INJ,IV,WOUND,CATH,NG,CARE --zones UB-STAGING
  }
  Write-Host ""
  Write-Host "Done. Add both tester phones to OTP_TEST_ACCOUNTS in Render." -ForegroundColor Green
}
catch {
  Write-Host "STOPPED: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
  Remove-Item Env:DATABASE_URL, Env:NODE_ENV, Env:ALLOW_FIXTURE_DATA, Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
