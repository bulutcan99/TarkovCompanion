@echo off
rem Tarkov Yardimci'yi baslatir. Ilk calistirmada bagimliliklari kurar.
cd /d "%~dp0"
if not exist node_modules\electron (
  echo Ilk kurulum yapiliyor...
  call npm install
)
call npm start
