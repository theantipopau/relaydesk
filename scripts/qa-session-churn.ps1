Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

param(
    [string]$BrokerUrl = "http://localhost:8787",
    [Parameter(Mandatory = $true)]
    [string]$TargetDeviceId,
    [int]$Cycles = 5,
    [string]$Email = "qa-churn@relaydesk.local"
)

function Write-Info([string]$Message) {
    Write-Host "[RelayDesk:qa] $Message" -ForegroundColor Cyan
}

function Invoke-RelayDeskJson {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Method,
        [Parameter(Mandatory = $true)]
        [string]$Url,
        [hashtable]$Headers,
        [object]$Body
    )

    $params = @{
        Method = $Method
        Uri = $Url
    }
    if ($Headers) {
        $params.Headers = $Headers
    }
    if ($Body -ne $null) {
        $params.ContentType = "application/json"
        $params.Body = ($Body | ConvertTo-Json -Depth 10)
    }

    return Invoke-RestMethod @params
}

Write-Info "Signing in test user"
$auth = Invoke-RelayDeskJson -Method "POST" -Url "$BrokerUrl/auth/dev-signin" -Body @{ email = $Email; displayName = "QA Churn" }
$token = [string]$auth.accessToken
if ([string]::IsNullOrWhiteSpace($token)) {
    throw "No access token returned from /auth/dev-signin"
}
$headers = @{ Authorization = "Bearer $token" }

Write-Info "Starting churn cycles: $Cycles"
for ($i = 1; $i -le $Cycles; $i++) {
    Write-Info "Cycle $i request -> cancel"

    $requestBody = @{
        targetDeviceId = $TargetDeviceId
        requestedByClientType = "qa_harness"
        viewOnly = $true
        clipboard = $false
        fileTransfer = $false
        note = "QA churn cycle $i"
    }

    $sessionResponse = Invoke-RelayDeskJson -Method "POST" -Url "$BrokerUrl/sessions/request" -Headers $headers -Body $requestBody
    $sessionId = [string]$sessionResponse.session.id
    if ([string]::IsNullOrWhiteSpace($sessionId)) {
        throw "No session id returned in cycle $i"
    }

    Start-Sleep -Milliseconds 450

    $endBody = @{
        state = "cancelled"
        reason = "QA churn cycle $i"
    }
    $null = Invoke-RelayDeskJson -Method "POST" -Url "$BrokerUrl/sessions/$sessionId/end" -Headers $headers -Body $endBody

    Start-Sleep -Milliseconds 250
}

Write-Info "Churn complete"
