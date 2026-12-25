@echo off
title Brick Instruction Builder downloads
cd /d "%~dp0viewer"
if not exist node_modules call npm install
node get-downloads.js %*
pause
