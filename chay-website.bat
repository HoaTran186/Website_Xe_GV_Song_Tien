@echo off
chcp 65001 >nul
echo ========================================================
echo   KHOI CHAY HE THONG QUAN LY XE VA GIAO VIEN SONG TIEN
echo ========================================================
echo.
echo [0/2] Dang tat cac tien trinh Backend/Frontend cu (neu dang chiem cong 5000 / 5173)...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":5000 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":5173 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1
timeout /t 1 /nobreak >nul

echo [1/2] Dang khoi chay Backend API Server (Port 5000 - Tu dong nap lai khi sua code)...
start "Song Tien Backend API (Port 5000)" cmd /k "cd /d %~dp0backend && npm run dev"

timeout /t 2 /nobreak >nul

echo [2/2] Dang khoi chay Giao dien Website React (Port 5173)...
start "Song Tien Website Frontend (Port 5173)" cmd /k "cd /d %~dp0frontend && npm run dev"

timeout /t 3 /nobreak >nul
echo Dang mo trinh duyet tai http://localhost:5173 ...
start http://localhost:5173
