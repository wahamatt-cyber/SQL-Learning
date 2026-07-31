@echo off
title MPI ERP Backend Server (Port 3000)
echo ============================================
echo  MPI ERP Backend Server
echo  Port    : 3000
echo  Database: erpdb @ localhost:5432
echo  Login   : http://localhost:3000/api/health
echo ============================================
echo.
echo Default Users:
echo   newuser / 12345  (Maker)
echo   manager / 12345  (Approver)
echo.
cd /d "%~dp0"
echo Starting server... (Press Ctrl+C to stop)
echo.
"C:\Program Files\nodejs\node.exe" server.js
echo.
echo Server stopped.
pause
