$ErrorActionPreference = "Stop"

$AppDir = "C:\CentralDGS"
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
Set-Location $AppDir

Write-Host "=== 1. Baixando Central DGS Oficial (~0.84 MB) ===" -ForegroundColor Cyan
$CoreZip = "$AppDir\Central_DGS_Core.zip"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest -Uri "https://digitalsupply.pro/downloads/Central_DGS_Core.zip" -OutFile $CoreZip -UseBasicParsing
Expand-Archive -Path $CoreZip -DestinationPath $AppDir -Force
Remove-Item $CoreZip -Force -ErrorAction SilentlyContinue

Write-Host "=== 2. Instalando Python 3.11 e FFmpeg (sem winget) ===" -ForegroundColor Cyan
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    $PyExe = "$env:TEMP\python-3.11.9-amd64.exe"
    Write-Host "Baixando Python 3.11.9..."
    Invoke-WebRequest -Uri "https://www.python.org/ftp/python/3.11.9/python-3.11.9-amd64.exe" -OutFile $PyExe -UseBasicParsing
    Start-Process -FilePath $PyExe -ArgumentList "/quiet InstallAllUsers=1 PrependPath=1 Include_test=0" -Wait
    Remove-Item $PyExe -Force -ErrorAction SilentlyContinue
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    $FfZip = "$env:TEMP\ffmpeg.zip"
    $FfDir = "C:\ffmpeg"
    Write-Host "Baixando FFmpeg..."
    Invoke-WebRequest -Uri "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip" -OutFile $FfZip -UseBasicParsing
    Expand-Archive -Path $FfZip -DestinationPath $FfDir -Force
    $BinDir = (Get-ChildItem -Path $FfDir -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1).DirectoryName
    $MachPath = [System.Environment]::GetEnvironmentVariable("Path","Machine")
    if ($MachPath -notlike "*$BinDir*") {
        [System.Environment]::SetEnvironmentVariable("Path", "$MachPath;$BinDir", "Machine")
    }
    $env:Path = "$env:Path;$BinDir"
    Remove-Item $FfZip -Force -ErrorAction SilentlyContinue
}

Write-Host "=== 3. Instalando dependencias Python e Playwright Chromium ===" -ForegroundColor Cyan
python -m pip install --upgrade pip
if (Test-Path "$AppDir\requirements.txt") {
    python -m pip install -r "$AppDir\requirements.txt"
} else {
    python -m pip install fastapi uvicorn httpx pydantic playwright python-multipart google-genai yt-dlp pillow opencv-python-headless
}
python -m playwright install chromium

Write-Host "=== 4. Liberando porta 8787 no Firewall do Windows ===" -ForegroundColor Cyan
if (-not (Get-NetFirewallRule -DisplayName "Central DGS Web 8787" -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName "Central DGS Web 8787" -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow | Out-Null
}

Write-Host "=== 5. Criando inicializacao em Modo Web Multi-Usuario ===" -ForegroundColor Cyan
@"
@echo off
cd /d C:\CentralDGS
set DGS_WEB_MODE=true
set NEXT_PUBLIC_SUPABASE_URL=https://oipbnfcahgmqiwpqhnvt.supabase.co
set META_APP_ID=1389943706440877
set META_APP_SECRET=2b990df24d1437680d94895ff763ad16
python -m uvicorn backend.app:app --host 0.0.0.0 --port 8787
"@ | Set-Content -Path "$AppDir\start_web_server.bat" -Encoding ASCII

$Action = New-ScheduledTaskAction -Execute "$AppDir\start_web_server.bat" -WorkingDirectory $AppDir
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
Register-ScheduledTask -TaskName "CentralDGS_WebServer" -Action $Action -Trigger $Trigger -Principal $Principal -Force | Out-Null
Start-ScheduledTask -TaskName "CentralDGS_WebServer"

Write-Host "=== CONCLUIDO! Central DGS Web rodando na porta 8787 ===" -ForegroundColor Green
