@echo off
setlocal

cd /d "%~dp0"
if not exist "package.json" (
    echo ERROR: package.json not found next to this BAT file.
    goto failed
)

echo ==================================================
echo   Building MediaForge for Windows
echo ==================================================

if exist "release\win-unpacked" (
    echo Removing previous unpacked build...
    rmdir /s /q "release\win-unpacked"
    if exist "release\win-unpacked" (
        echo ERROR: Could not remove release\win-unpacked.
        echo Close MediaForge and try again.
        goto failed
    )
)

call npm run dist:win
if errorlevel 1 goto failed

echo.
echo Build completed successfully. Check the release folder.
pause
exit /b 0

:failed
echo.
echo Build failed. See the messages above.
pause
exit /b 1