@echo off
setlocal
set "ROOT=%~dp0"

echo Starting BurnBrake Backend on http://localhost:8000 ...
start "BurnBrake Backend" cmd /k "cd /d "%ROOT%backend" && .\.venv\Scripts\uvicorn.exe main:app --reload --port 8000"

timeout /t 2 /nobreak >nul

echo Starting BurnBrake Frontend on http://localhost:5173 ...
start "BurnBrake Frontend" cmd /k "cd /d "%ROOT%frontend" && npm run dev"

timeout /t 3 /nobreak >nul
start "" http://localhost:5173

echo BurnBrake is launching in two windows.
