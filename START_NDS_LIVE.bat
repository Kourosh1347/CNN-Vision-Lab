@echo off
setlocal
cd /d "%~dp0"
title CNN Vision Lab
color 0B
set "CNN_VISION_PORT=8083"

echo ============================================================
echo   CNN Vision Lab ^| Live Engine and Dashboard
echo ============================================================
echo.

rem Reuse the running local dashboard instead of starting a second scanner.
powershell -NoProfile -Command "if (Test-NetConnection 127.0.0.1 -Port 8083 -InformationLevel Quiet) { exit 0 } else { exit 1 }" >nul 2>&1
if not errorlevel 1 (
    echo CNN Vision Lab is already running. Opening the dashboard...
    start "" "http://127.0.0.1:8083/"
    exit /b 0
)

rem Prefer the bundled runtime; keep existing development environments usable.
set "NDS_PYTHON=%~dp0runtime\python.exe"
if not exist "%NDS_PYTHON%" set "NDS_PYTHON=%~dp0.venv\Scripts\python.exe"
if not exist "%NDS_PYTHON%" set "NDS_PYTHON=%~dp0..\.venv\Scripts\python.exe"
if not exist "%NDS_PYTHON%" (
    echo The Python runtime folder is missing.
    echo Extract the complete NDS package, including the runtime folder, then retry.
    pause
    exit /b 1
)

"%NDS_PYTHON%" -c "import MetaTrader5, numpy, pandas, scipy, sklearn" >nul 2>&1
if errorlevel 1 (
    rem Reuse an installed Python 3.12 when the project environment is incomplete.
    py -3.12 -c "import MetaTrader5, numpy, pandas, scipy, sklearn" >nul 2>&1
    if errorlevel 1 (
        echo The project runtime and Python 3.12 are missing required packages.
        echo Install the dependencies listed in requirements.txt, then retry.
        pause
        exit /b 1
    )
    for /f "delims=" %%P in ('py -3.12 -c "import sys; print(sys.executable)"') do set "NDS_PYTHON=%%P"
)

echo Starting CNN Vision Lab...
echo Keep this window open while the dashboard is in use.
echo Dashboard: http://127.0.0.1:8083/
echo.
"%NDS_PYTHON%" "%~dp0live_codex_launcher.py"
if errorlevel 1 echo NDS stopped with an error.
pause
