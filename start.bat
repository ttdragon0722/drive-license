@echo off
cd /d "%~dp0"
echo Quiz server:http://localhost:8000
start "" http://localhost:8000
python -m http.server 8000 --bind 127.0.0.1
