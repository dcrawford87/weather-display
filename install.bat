@echo off
setlocal
title Install Weather on the display
cd /d "%~dp0"
if not exist weather.apk (echo weather.apk must be in the same folder as this file. & goto end)

set "ADB=adb"
where adb >nul 2>nul && goto haveadb
set "ADB=%~dp0platform-tools\adb.exe"
if exist "%ADB%" goto haveadb
echo Downloading Google's Android install tool, one time only...
curl -L -o platform-tools.zip https://dl.google.com/android/repository/platform-tools-latest-windows.zip || goto fail
tar -xf platform-tools.zip || goto fail
del platform-tools.zip

:haveadb
if exist display-ip.txt set /p IP=<display-ip.txt
if defined IP goto connect
echo.
echo On the display: Settings, System, About tablet shows its IP address.
set /p "IP=Type the display's IP address, for example 192.168.1.50: "

:connect
"%ADB%" connect %IP%:5555
echo If the display asks to allow debugging, tick "Always allow" and tap OK.
"%ADB%" -s %IP%:5555 wait-for-device
"%ADB%" -s %IP%:5555 install -r weather.apk || goto fail
>display-ip.txt echo %IP%
"%ADB%" -s %IP%:5555 shell am start -n com.david.weather/.MainActivity
echo.
echo Done. Weather is open on the display.
goto end

:fail
echo.
echo That did not work. Check that ADB over network is on and the IP address is right.
if exist display-ip.txt del display-ip.txt

:end
pause
