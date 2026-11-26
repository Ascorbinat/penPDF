@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org and run this again.
  pause
  exit /b 1
)
call npm install
if errorlevel 1 (
  echo npm install failed.
  pause
  exit /b 1
)
call npm run dist
if errorlevel 1 (
  echo Build failed.
  pause
  exit /b 1
)
echo.
echo Done. The installer and zip are in the "dist" folder.
start "" "%~dp0dist"
pause
