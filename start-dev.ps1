# Alternative dev script that starts all components manually
# This avoids the Node.js dev.mjs script which has issues on Windows

$ErrorActionPreference = "Stop"

$scriptPath = Split-Path -Parent $MyInvocation.MyCommand.Path
$monoRoot = "$scriptPath\vacation-monorepo"

Write-Host "[dev] Building packages..." -ForegroundColor Cyan

Set-Location $monoRoot

# Build required packages
Write-Host "[dev] Building @vacation/contracts..." -ForegroundColor Yellow
pnpm --filter @vacation/contracts build
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to build @vacation/contracts"
  exit 1
}

Write-Host "[dev] Building @vacation/mcp-tools..." -ForegroundColor Yellow
pnpm --filter @vacation/mcp-tools build
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to build @vacation/mcp-tools"
  exit 1
}

# Stop-Job ends the PowerShell job but not the node servers it started, so a
# previous run can leave them holding the ports. Free the ports first (only
# node processes are stopped), otherwise the new servers fail with EADDRINUSE.
function Stop-ProcessTree([int]$ProcessId) {
  Get-CimInstance Win32_Process -Filter "ParentProcessId=$ProcessId" -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-ProcessTree $_.ProcessId }
  Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
}

$ports = 3000, 4000, 4001
foreach ($port in $ports) {
  $owners = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
  foreach ($owner in $owners) {
    $proc = Get-Process -Id $owner -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq "node") {
      Write-Host "[dev] Port $port is held by a leftover node process ($owner); stopping it." -ForegroundColor Yellow
      Stop-ProcessTree $owner
    } elseif ($proc) {
      Write-Error "Port $port is in use by $($proc.ProcessName) ($owner). Close it and retry."
      exit 1
    }
  }
}

# Load API keys like scripts/dev.mjs: root .env, then apps/orchestrator/.env
# (wins); variables already set in the shell win over both. The MCP tools
# server reads no .env file itself, so without this it has no API keys.
$shellEnv = @{}
Get-ChildItem Env: | ForEach-Object { $shellEnv[$_.Name] = $true }
$fileEnv = [ordered]@{}
foreach ($file in "$monoRoot\.env", "$monoRoot\apps\orchestrator\.env") {
  if (-not (Test-Path $file)) { continue }
  foreach ($line in Get-Content $file) {
    if ($line -match '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
      $value = $Matches[2]
      if ($value -match '^"(.*)"$' -or $value -match "^'(.*)'$") { $value = $Matches[1] }
      $fileEnv[$Matches[1]] = $value
    }
  }
}
foreach ($key in $fileEnv.Keys) {
  if (-not $shellEnv.ContainsKey($key)) { Set-Item -Path "Env:$key" -Value $fileEnv[$key] }
}
foreach ($key in "GEOAPIFY_API_KEY", "LITEAPI_API_KEY", "DUFFEL_ACCESS_TOKEN") {
  if (-not (Get-Item "Env:$key" -ErrorAction SilentlyContinue).Value) {
    Write-Host "[dev] Warning: $key is not set in .env; live searches will fail." -ForegroundColor Yellow
  }
}

# Same wiring as scripts/dev.mjs (live mode). Next.js only reads env files in
# apps/web, so without these the web app's agent route stays disabled and
# "Find Best Trip" fails straight back to the start screen. Jobs inherit them.
$env:NEXT_PUBLIC_USE_MOCK = "false"
$env:NEXT_PUBLIC_ORCHESTRATOR_URL = "http://localhost:4000"
$env:ORCHESTRATOR_PORT = "4000"
$env:MCP_PORT = "4001"
$env:MCP_SERVER_URL = "http://localhost:4001/mcp"
$env:USE_MOCK_TOOLS = "false"

Write-Host "[dev] Builds completed. Starting services..." -ForegroundColor Green

# Create scriptblock to run in background
$toolsBlock = {
  Set-Location $args[0]
  Write-Host "[tools] Starting MCP tools server..." -ForegroundColor Magenta
  pnpm --filter @vacation/mcp-tools start
}

$orchBlock = {
  Set-Location $args[0]
  Write-Host "[orch] Starting orchestrator..." -ForegroundColor Cyan
  pnpm --filter orchestrator dev
}

$webBlock = {
  Set-Location $args[0]
  Write-Host "[web] Starting Next.js web server..." -ForegroundColor Green
  pnpm --filter @vacation/web exec next dev -p 3000
}

# Start background jobs
$toolsJob = Start-Job -ScriptBlock $toolsBlock -ArgumentList $monoRoot
$orchJob = Start-Job -ScriptBlock $orchBlock -ArgumentList $monoRoot
$webJob = Start-Job -ScriptBlock $webBlock -ArgumentList $monoRoot

Write-Host ""
Write-Host "Services started!" -ForegroundColor Green
Write-Host "  Web:         http://localhost:3000" -ForegroundColor Green
Write-Host "  Orchestrator: http://localhost:4000" -ForegroundColor Green
Write-Host "  MCP Tools:    http://localhost:4001/mcp" -ForegroundColor Green
Write-Host ""
Write-Host "Press Ctrl+C to stop all services" -ForegroundColor Yellow
Write-Host ""

$jobs = @{ "tools" = $toolsJob; "orch" = $orchJob; "web" = $webJob }

# Kills every node process started by the jobs, not just the job hosts.
function Stop-AllServices {
  foreach ($port in $ports) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
      Select-Object -ExpandProperty OwningProcess -Unique |
      ForEach-Object {
        $proc = Get-Process -Id $_ -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -eq "node") { Stop-ProcessTree $_ }
      }
  }
  Get-Job | Stop-Job -ErrorAction SilentlyContinue
  Get-Job | Remove-Job -Force -ErrorAction SilentlyContinue
}

# Wait for any job to fail; stream service output meanwhile.
try {
while ($true) {
  foreach ($name in $jobs.Keys) {
    Receive-Job -Job $jobs[$name] -ErrorAction Continue 2>&1 |
      ForEach-Object { Write-Host "[$name] $_" }
  }

  $runningJobs = @(Get-Job -State Running)

  if ($runningJobs.Count -eq 0) {
    Write-Host "[dev] All services stopped" -ForegroundColor Red
    break
  }

  # Check if any job has completed or failed
  $stopped = $jobs.GetEnumerator() | Where-Object { $_.Value.State -in "Completed", "Failed", "Stopped" } | Select-Object -First 1
  if ($stopped) {
    Write-Host "[dev] Service '$($stopped.Key)' stopped unexpectedly. Its last output:" -ForegroundColor Red
    Receive-Job -Job $stopped.Value -ErrorAction Continue 2>&1 | ForEach-Object { Write-Host "[$($stopped.Key)] $_" }
    Write-Host "[dev] Cleaning up..." -ForegroundColor Red
    Stop-AllServices
    exit 1
  }

  Start-Sleep -Milliseconds 500
}
} finally {
  # Also runs on Ctrl+C, so no servers are left holding the ports.
  Stop-AllServices
}
