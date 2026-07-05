@echo off
setlocal

cd /d "%~dp0"

docker version >nul 2>&1
if errorlevel 1 (
  echo Docker is not reachable.
  echo Please start Docker Desktop, wait until it is ready, and run this file again.
  pause
  exit /b 1
)

if not exist "backend\.env" (
  echo backend\.env not found.
  echo Creating backend\.env from backend\.env.example ...
  copy "backend\.env.example" "backend\.env" >nul
  echo.
  echo Please edit backend\.env and fill API_KEY, BASE_URL and LLM_MODEL.
  echo Then run start-docker.bat again.
  pause
  exit /b 1
)

fc /b "backend\.env" "backend\.env.example" >nul
if not errorlevel 1 (
  echo backend\.env is still identical to backend\.env.example.
  echo Please edit backend\.env and fill API_KEY, BASE_URL and LLM_MODEL.
  echo Then run start-docker.bat again.
  pause
  exit /b 1
)

if "%PYTHON_BASE_IMAGE%"=="" (
  set "PYTHON_BASE_IMAGE=docker.m.daocloud.io/library/python:3.11-slim"
)

echo Base image: %PYTHON_BASE_IMAGE%
docker compose up -d --build
if errorlevel 1 (
  echo.
  echo Docker compose did not start the backend.
  echo Docker Desktop is running, but the image build or container start failed.
  echo If the log says "load metadata", "failed to fetch anonymous token", or "pull access denied",
  echo this is usually a registry/network problem while pulling the base image.
  echo Current base image: %PYTHON_BASE_IMAGE%
  echo.
  echo Try one of these before running start-docker.bat again:
  echo   set PYTHON_BASE_IMAGE=python:3.11-slim
  echo   set PYTHON_BASE_IMAGE=your-working-mirror/library/python:3.11-slim
  echo.
  echo You can also configure a Docker registry mirror in Docker Desktop.
  pause
  exit /b 1
)

echo.
powershell -NoProfile -Command "Write-Host ([char]0x5DF2 + [char]0x542F + [char]0x52A8)"
echo Backend: http://localhost:8000
echo Chrome extension: extension\dist
pause
