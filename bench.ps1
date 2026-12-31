param(
    [ValidateSet("p1", "p2", "p3", "p4", "p5")]
    [string]$Mode = "p3",

    [ValidateSet("hot", "warm", "stampede", "penetration")]
    [string]$Test = "stampede",

    [int]$Connections = 0,
    [int]$Duration = 0,
    [string]$BaseUrl = "http://localhost:3000"
)

$ErrorActionPreference = "Stop"

# Map test profile to endpoint and default load parameters
$profile = switch ($Test) {
    "hot"         { @{ Path = "/posts/1";        C = 500; D = 10 } }
    "warm"        { @{ Path = "/posts/1";        C = 500; D = 3  } }
    "stampede"    { @{ Path = "/posts/1";        C = 500; D = 12 } }
    "penetration" { @{ Path = "/posts/99999999"; C = 500; D = 10 } }
}

$c = if ($Connections -gt 0) { $Connections } else { $profile.C }
$d = if ($Duration -gt 0)    { $Duration }    else { $profile.D }
$targetUrl = "$BaseUrl$($profile.Path)"

Write-Host "`n=== ViewPulse Benchmark: Mode=$Mode | Test=$Test | c=$c | d=${d}s ===" -ForegroundColor Cyan

# 1. Reset Postgres & Valkey state
Write-Host "[1/4] Running reset.ps1..." -ForegroundColor Yellow
.\reset.ps1

# 2. Switch active strategy mode
Write-Host "[2/4] Switching strategy to '$Mode'..." -ForegroundColor Yellow
$modeBody = @{ mode = $Mode } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri "$BaseUrl/dev/mode" -ContentType "application/json" -Body $modeBody | Out-Null

# 3. Reset in-memory server metrics
Write-Host "[3/4] Resetting /dev/metrics..." -ForegroundColor Yellow
Invoke-RestMethod -Method Post -Uri "$BaseUrl/dev/metrics/reset" | Out-Null

# 4. Run autocannon directly (skips npx startup overhead)
Write-Host "[4/4] Running autocannon against $targetUrl..." -ForegroundColor Green
& ".\node_modules\.bin\autocannon" -c $c -d $d --latency --renderStatusCodes $targetUrl

# 5. Print final server-side metrics
Write-Host "`n=== Server Metrics (/dev/metrics) ===" -ForegroundColor Cyan
$metrics = Invoke-RestMethod -Method Get -Uri "$BaseUrl/dev/metrics"
$metrics | Format-List