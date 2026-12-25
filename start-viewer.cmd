@echo off
title Brick Instruction Viewer
cd /d "%~dp0viewer"
if not exist node_modules call npm install
node server.js --open
pause
