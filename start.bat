@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "ROOT=%~dp0"
set "NO_BROWSER=0"
if /I "%~1"=="--no-browser" set "NO_BROWSER=1"

echo.
echo  BurnBrake - Backend API Launcher
echo  ================================
echo.

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python was not found on PATH. Install Python 3.11+ and retry.
    exit /b 1
)

if not exist "%ROOT%backend\.env" (
    if exist "%ROOT%backend\.env.example" (
        echo [SETUP] Creating backend\.env from backend\.env.example ...
        copy /Y "%ROOT%backend\.env.example" "%ROOT%backend\.env" >nul
    )
)

if not exist "%ROOT%backend\.venv\Scripts\uvicorn.exe" (
    echo [SETUP] Creating Python virtualenv and installing backend dependencies ...
    python -m venv "%ROOT%backend\.venv"
    if errorlevel 1 exit /b 1
    "%ROOT%backend\.venv\Scripts\python.exe" -m pip install --upgrade pip >nul
    "%ROOT%backend\.venv\Scripts\pip.exe" install -r "%ROOT%backend\requirements.txt"
    if errorlevel 1 exit /b 1
)

echo [CHECK] Checking port 8000 ...
powershell -NoProfile -Command ^
  "$pids = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique;" ^
  "foreach ($p in $pids) { if ($p -and $p -ne 0) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue } }"

echo [START] Launching BurnBrake Backend (http://localhost:8000) ...
start "BurnBrake Backend" cmd /k "cd /d "%ROOT%backend" && .\.venv\Scripts\uvicorn.exe main:app --reload --host 127.0.0.1 --port 8000"

echo.
echo  API Docs: http://localhost:8000/docs
echo.

if "%NO_BROWSER%"=="0" (
    start "" http://localhost:8000/docs
)

endlocal
