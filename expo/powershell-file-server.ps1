# 認証付きPowerShellファイルサーバー
# Windows Server 2019対応

param(
    [int]$Port = 8080,
    [string]$Directory = "\\192.168.0.199\HDD-uedahonsya",
    [string]$Username = "admin", 
    [string]$Password = "secure123"
)

Write-Host "=== 認証付きPowerShellファイルサーバー ===" -ForegroundColor Cyan
Write-Host "ポート: $Port"
Write-Host "ディレクトリ: $Directory" 
Write-Host "認証: $Username / $Password"
Write-Host "=========================================" -ForegroundColor Cyan

# HTTPリスナー作成
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://+:$Port/")

try {
    $listener.Start()
    Write-Host "`nサーバーが起動しました！" -ForegroundColor Green
    Write-Host "URL: http://localhost:$Port"
    Write-Host "認証: $Username / $Password"
    Write-Host "`n停止するには Ctrl+C を押してください" -ForegroundColor Yellow

    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $request = $context.Request
        $response = $context.Response
        
        # CORS設定
        $response.Headers.Add("Access-Control-Allow-Origin", "*")
        $response.Headers.Add("Access-Control-Allow-Headers", "Authorization, Content-Type")
        $response.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        
        # 認証チェック
        $authHeader = $request.Headers["Authorization"]
        $authenticated = $false
        
        if ($authHeader -and $authHeader.StartsWith("Basic ")) {
            $credentials = $authHeader.Substring(6)
            $decodedCredentials = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($credentials))
            $userPass = $decodedCredentials.Split(":", 2)
            
            if ($userPass.Length -eq 2 -and $userPass[0] -eq $Username -and $userPass[1] -eq $Password) {
                $authenticated = $true
            }
        }
        
        if (-not $authenticated) {
            # 認証要求
            $response.StatusCode = 401
            $response.Headers.Add("WWW-Authenticate", 'Basic realm="File Server"')
            $response.ContentType = "text/html; charset=utf-8"
            
            $html = @"
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>認証が必要です</title>
</head>
<body>
    <h1>401 - 認証が必要です</h1>
    <p>このサーバーにアクセスするにはユーザー名とパスワードが必要です。</p>
</body>
</html>
"@
            $buffer = [System.Text.Encoding]::UTF8.GetBytes($html)
            $response.OutputStream.Write($buffer, 0, $buffer.Length)
            $response.OutputStream.Close()
            continue
        }
        
        # パス処理
        $urlPath = [System.Web.HttpUtility]::UrlDecode($request.Url.AbsolutePath)
        if ($urlPath -eq "/") { $urlPath = "" }
        
        $fullPath = Join-Path $Directory $urlPath
        
        # セキュリティチェック
        if ($fullPath.Contains("..")) {
            $response.StatusCode = 400
            $response.Close()
            continue
        }
        
        Write-Host "$(Get-Date -Format 'HH:mm:ss') GET $urlPath - " -NoNewline
        
        if (Test-Path $fullPath -PathType Container) {
            # ディレクトリ一覧
            $response.ContentType = "text/html; charset=utf-8"
            
            $items = Get-ChildItem -Path $fullPath | ForEach-Object {
                $isDir = $_.PSIsContainer
                $name = $_.Name
                $path = if ($urlPath -eq "") { "/$name" } else { "$urlPath/$name" }
                $size = if ($isDir) { "フォルダ" } else { "{0:N2} MB" -f ($_.Length / 1MB) }
                $modified = $_.LastWriteTime.ToString("yyyy-MM-dd HH:mm")
                
                @"
                <a href="$path" class="file-item">
                    <div class="file-icon">$(if ($isDir) { "📁" } else { "📄" })</div>
                    <div class="file-info">
                        <div class="file-name">$name</div>
                        <div class="file-details">$size • $modified</div>
                    </div>
                </a>
"@
            }
            
            $breadcrumb = if ($urlPath) {
                $parts = $urlPath.Split("/", [StringSplitOptions]::RemoveEmptyEntries)
                $crumbs = @('<a href="/">ホーム</a>')
                $currentPath = ""
                foreach ($part in $parts) {
                    $currentPath += "/$part"
                    $crumbs += "<a href=`"$currentPath`">$part</a>"
                }
                $crumbs -join " / "
            } else {
                "ホーム"
            }
            
            $html = @"
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>ファイルブラウザー</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 20px; background: #f8f9fa; }
        .header { background: white; border-radius: 8px; padding: 20px; margin-bottom: 20px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
        .header h1 { margin: 0 0 10px 0; color: #4ECDC4; }
        .breadcrumb { font-size: 14px; color: #666; }
        .breadcrumb a { color: #4ECDC4; text-decoration: none; }
        .file-list { background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
        .file-item { display: flex; align-items: center; padding: 12px 20px; border-bottom: 1px solid #eee; text-decoration: none; color: #333; }
        .file-item:hover { background: #f8f9fa; }
        .file-icon { margin-right: 12px; font-size: 20px; }
        .file-info { flex: 1; }
        .file-name { font-weight: 500; margin-bottom: 2px; }
        .file-details { font-size: 12px; color: #666; }
    </style>
</head>
<body>
    <div class="header">
        <h1>📁 ファイルブラウザー</h1>
        <div class="breadcrumb">$breadcrumb</div>
    </div>
    <div class="file-list">
        $($items -join "`n")
    </div>
</body>
</html>
"@
            
            $buffer = [System.Text.Encoding]::UTF8.GetBytes($html)
            $response.OutputStream.Write($buffer, 0, $buffer.Length)
            Write-Host "200 (ディレクトリ)" -ForegroundColor Green
            
        } elseif (Test-Path $fullPath -PathType Leaf) {
            # ファイル送信
            $fileInfo = Get-Item $fullPath
            $response.ContentType = "application/octet-stream"
            $response.Headers.Add("Content-Disposition", "inline; filename=`"$($fileInfo.Name)`"")
            
            $fileStream = [System.IO.File]::OpenRead($fullPath)
            $fileStream.CopyTo($response.OutputStream)
            $fileStream.Close()
            Write-Host "200 (ファイル)" -ForegroundColor Green
            
        } else {
            # 404エラー
            $response.StatusCode = 404
            Write-Host "404" -ForegroundColor Red
        }
        
        $response.OutputStream.Close()
    }
}
catch {
    Write-Host "`nエラー: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    if ($listener.IsListening) {
        $listener.Stop()
        Write-Host "`nPowerShellファイルサーバーが停止されました。" -ForegroundColor Yellow
    }
}