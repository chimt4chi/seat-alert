@echo off
cd /d "%~dp0online"
where python >nul 2>nul
if errorlevel 1 (py -3 put_online.py) else (python put_online.py)
if errorlevel 1 pause
