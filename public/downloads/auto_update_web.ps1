$ErrorActionPreference = "SilentlyContinue"
$AppDir = "C:\CentralDGS"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

try {
    $ts = [int][double]::Parse((Get-Date -UFormat %s))
    $remote = Invoke-RestMethod -Uri "https://digitalsupply.pro/downloads/version.json?_t=$ts" -TimeoutSec 15
    $remoteVer = ($remote.version | Out-String).Trim()
    if (-not $remoteVer) { exit 0 }

    $localVer = ""
    if (Test-Path "$AppDir\backend\version.py") {
        $vTxt = Get-Content "$AppDir\backend\version.py" -Raw
        if ($vTxt -match 'VERSION\s*=\s*"([^"]+)"') {
            $localVer = $matches[1].Trim()
        }
    }

    if ($remoteVer -ne $localVer) {
        Stop-ScheduledTask -TaskName "CentralDGS_WebServer"
        Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -match 'uvicorn' } | Invoke-CimMethod -MethodName Terminate | Out-Null
        Start-Sleep -Seconds 2

        $patchZip = "$AppDir\auto_patch.zip"
        Invoke-WebRequest -Uri "https://digitalsupply.pro/downloads/Central_DGS_Patch.zip?_t=$ts" -OutFile $patchZip -UseBasicParsing
        if (Test-Path $patchZip) {
            Expand-Archive -Path $patchZip -DestinationPath $AppDir -Force
            Remove-Item $patchZip -Force
        }
        Start-ScheduledTask -TaskName "CentralDGS_WebServer"
    }
} catch {}
