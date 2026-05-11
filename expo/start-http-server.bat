@echo off
echo HTTPファイルサーバーを起動します...
echo.

REM 管理者権限チェック
net session >nul 2>&1
if %errorLevel% == 0 (
    echo 管理者権限で実行中...
) else (
    echo エラー: 管理者権限で実行してください
    echo このbatファイルを右クリック → "管理者として実行" を選択してください
    pause
    exit /b 1
)

REM 設定値（必要に応じて変更してください）
set SERVER_PORT=8080
set SERVER_DIR=C:\Users\%USERNAME%\Documents
set SERVER_USER=admin
set SERVER_PASS=secure123

echo 設定:
echo   ポート: %SERVER_PORT%
echo   ディレクトリ: %SERVER_DIR%
echo   ユーザー名: %SERVER_USER%
echo   パスワード: %SERVER_PASS%
echo.

REM ディレクトリ存在確認
if not exist "%SERVER_DIR%" (
    echo エラー: ディレクトリ '%SERVER_DIR%' が見つかりません
    echo 設定を確認してください
    pause
    exit /b 1
)

REM PowerShellスクリプト存在確認
if not exist "powershell-file-server.ps1" (
    echo エラー: powershell-file-server.ps1 が見つかりません
    echo このbatファイルと同じフォルダに配置してください
    pause
    exit /b 1
)

echo サーバーを起動中...
echo 停止するには Ctrl+C を押してください
echo.

REM PowerShellスクリプト実行
powershell.exe -ExecutionPolicy Bypass -File "powershell-file-server.ps1" -Port %SERVER_PORT% -Directory "%SERVER_DIR%" -Username %SERVER_USER% -Password %SERVER_PASS%

echo.
echo サーバーが停止しました
pause