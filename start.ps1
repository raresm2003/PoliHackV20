# One command to run the whole app from a fresh clone: .\start.ps1
#
# Installs what's missing, then starts the fullest mode your API keys allow
# (keys go in vacation-monorepo/apps/orchestrator/.env; without them the app
# still runs on mock data). Extra args pick a mode: .\start.ps1 mock

$ErrorActionPreference = "Stop"

# Navigate to vacation-monorepo directory
$scriptPath = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location "$scriptPath/vacation-monorepo"

# Check if Node.js is installed
$nodeCheck = $null
try {
  $nodeCheck = node --version
  Write-Host "[start] Node.js found: $nodeCheck"
} catch {
  Write-Error "Node.js 20+ is required: https://nodejs.org"
  exit 1
}

# Check if pnpm is installed
$pnpmCheck = $null
try {
  $pnpmCheck = pnpm --version
  Write-Host "[start] pnpm found: $pnpmCheck"
} catch {
  Write-Host "[start] pnpm not found, enabling it with corepack..."
  try {
    corepack enable pnpm 2>$null
  } catch {
    npm install -g pnpm
  }
}

# Install dependencies if needed
$nodeModulesExists = Test-Path "node_modules"
$lockfileNewer = $false

if ($nodeModulesExists) {
  $lockfilePath = "pnpm-lock.yaml"
  $modulesPath = "node_modules/.modules.yaml"

  if ((Test-Path $lockfilePath) -and (Test-Path $modulesPath)) {
    $lockfileTime = (Get-Item $lockfilePath).LastWriteTime
    $modulesTime = (Get-Item $modulesPath).LastWriteTime
    $lockfileNewer = $lockfileTime -gt $modulesTime
  }
}

if (-not $nodeModulesExists -or $lockfileNewer) {
  Write-Host "[start] installing dependencies..."
  pnpm install
}

# Create .env file from template if it doesn't exist
$envPath = "apps/orchestrator/.env"
$envTemplate = ".env.example"

if (-not (Test-Path $envPath)) {
  Copy-Item $envTemplate $envPath
  Write-Host "[start] created $envPath from $envTemplate (add your API keys there)."
}

# Start the dev server
$args = $args
if ($args.Count -gt 0) {
  pnpm dev $args
} else {
  pnpm dev
}
