@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "ROOT=%~dp0"
set "NO_BROWSER=0"
if /I "%~1"=="--no-browser" set "NO_BROWSER=1"

echo.
echo  BurnBrake - Local Launcher
echo  ==========================
echo.

:: 1. Verify required runtimes
where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python was not found on PATH. Install Python 3.11+ and retry.
    exit /b 1
)
where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js / npm was not found on PATH. Install Node.js 18+ and retry.
    exit /b 1
)

:: 2. Ensure backend .env exists
if not exist "%ROOT%backend\.env" (
    if exist "%ROOT%backend\.env.example" (
        echo [SETUP] Creating backend\.env from backend\.env.example ...
        copy /Y "%ROOT%backend\.env.example" "%ROOT%backend\.env" >nul
    ) else (
        echo [WARN] backend\.env not found. Starting with default environment variables.
    )
)

:: 3. Ensure backend virtualenv and dependencies exist
if not exist "%ROOT%backend\.venv\Scripts\uvicorn.exe" (
    echo [SETUP] Creating Python virtualenv and installing backend dependencies ...
    python -m venv "%ROOT%backend\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create backend\.venv.
        exit /b 1
    )
    "%ROOT%backend\.venv\Scripts\python.exe" -m pip install --upgrade pip >nul
    "%ROOT%backend\.venv\Scripts\pip.exe" install -r "%ROOT%backend\requirements.txt"
    if errorlevel 1 (
        echo [ERROR] Failed to install backend requirements.
        exit /b 1
    )
)

:: 4. Ensure frontend node_modules exist
if not exist "%ROOT%frontend\node_modules" (
    echo [SETUP] Installing frontend dependencies ...
    pushd "%ROOT%frontend"
    call npm install
    if errorlevel 1 (
        popd
        echo [ERROR] npm install failed.
        exit /b 1
    )
    popd
)

:: 5. Free stale listeners on ports 8000 and 5173 so fresh code always boots cleanly
echo [CHECK] Checking ports 8000 and 5173 ...
powershell -NoProfile -Command ^
  "$ports = @(8000, 5173);" ^
  "$pids = Get-NetTCPConnection -LocalPort $ports -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique;" ^
  "foreach ($p in $pids) { if ($p -and $p -ne 0) { Write-Host ('  Stopping stale process PID ' + $p); Stop-Process -Id $p -Force -ErrorAction SilentlyContinue } }"

:: 6. Launch Backend and Frontend
echo [START] Launching BurnBrake Backend (http://localhost:8000) ...
start "BurnBrake Backend" cmd /k "cd /d "%ROOT%backend" && .\.venv\Scripts\uvicorn.exe main:app --reload --host 127.0.0.1 --port 8000"

echo [START] Launching BurnBrake Frontend (http://localhost:5173) ...
start "BurnBrake Frontend" cmd /k "cd /d "%ROOT%frontend" && npm run dev -- --port 5173"

:: 7. Wait until both servers respond
echo [WAIT]  Waiting for Backend and Frontend to become ready ...
powershell -NoProfile -Command ^
  "$deadline = (Get-Date).AddSeconds(30);" ^
  "$beOk = $false; $feOk = $false;" ^
  "while ((Get-Date) -lt $deadline) {" ^
  "  if (-not $beOk) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $beOk = $true } } catch {} }" ^
  "  if (-not $feOk) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:5173/' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $feOk = $true } } catch {} }" ^
  "  if ($beOk -and $feOk) { break }" ^
  "  Start-Sleep -Milliseconds 500" ^
  "}" ^
  "if ($beOk) { Write-Host '  [OK] Backend ready:  http://localhost:8000' } else { Write-Host '  [WARN] Backend still starting on http://localhost:8000' }" ^
  "if ($feOk) { Write-Host '  [OK] Frontend ready: http://localhost:5173' } else { Write-Host '  [WARN] Frontend still starting on http://localhost:5173' }"

echo.
echo  API Docs : http://localhost:8000/docs
echo  Dashboard: http://localhost:5173
echo.

if "%NO_BROWSER%"=="0" (
    start "" http://localhost:5173
)

endlocal
