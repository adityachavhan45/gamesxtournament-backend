@echo off
cd /d "%~dp0"
echo === Installing packages ===
call npm install
echo.
echo === Creating database, table and admin accounts ===
call npm run seed
echo.
echo SAVE the passwords printed above (shown only once).
pause
