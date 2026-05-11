#!/usr/bin/env node

/**
 * 認証付きHTTPファイルサーバー
 * 
 * 使用方法:
 * node http-file-server.js [ポート] [ディレクトリ] [ユーザー名] [パスワード]
 * 
 * 例:
 * node http-file-server.js 8080 /path/to/files admin password123
 * node http-file-server.js 8080 "C:\Users\shona\Documents" admin password123
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

// 設定
const PORT = process.argv[2] || 8080;
const BASE_DIR = process.argv[3] || process.cwd();
const USERNAME = process.argv[4] || 'admin';
const PASSWORD = process.argv[5] || 'password';

console.log('=== 認証付きHTTPファイルサーバー ===');
console.log(`ポート: ${PORT}`);
console.log(`ディレクトリ: ${BASE_DIR}`);
console.log(`認証: ${USERNAME} / ${PASSWORD}`);
console.log('=====================================');

// MIMEタイプマッピング
const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
};

// Basic認証をチェック
function checkAuth(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return false;

  const auth = authHeader.split(' ')[1];
  if (!auth) return false;

  const credentials = Buffer.from(auth, 'base64').toString().split(':');
  const username = credentials[0];
  const password = credentials[1];

  return username === USERNAME && password === PASSWORD;
}

// 認証エラーレスポンス
function sendAuthRequired(res) {
  res.writeHead(401, {
    'WWW-Authenticate': 'Basic realm="File Server"',
    'Content-Type': 'text/html; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(`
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
  `);
}

// エラーレスポンス
function sendError(res, statusCode, message) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>エラー ${statusCode}</title>
    </head>
    <body>
      <h1>${statusCode} - ${message}</h1>
    </body>
    </html>
  `);
}

// ファイルサイズを人間が読める形式に変換
function formatFileSize(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// ディレクトリ一覧をHTMLで表示
function sendDirectoryListing(res, dirPath, relativePath) {
  fs.readdir(dirPath, { withFileTypes: true }, (err, entries) => {
    if (err) {
      sendError(res, 500, 'ディレクトリの読み込みに失敗しました');
      return;
    }

    // パンくずリスト用のパス配列を作成
    const pathParts = relativePath.split('/').filter(p => p);
    const breadcrumbs = [{ name: 'ホーム', path: '/' }];
    let currentPath = '';
    
    pathParts.forEach(part => {
      currentPath += '/' + part;
      breadcrumbs.push({ name: part, path: currentPath });
    });

    const items = [];
    
    // 親ディレクトリへのリンク（ルートでない場合）
    if (relativePath !== '' && relativePath !== '/') {
      const parentPath = path.dirname(relativePath);
      items.push({
        name: '..',
        isDirectory: true,
        path: parentPath === '\\' ? '/' : parentPath.replace(/\\/g, '/'),
        size: 0,
        mtime: new Date(),
      });
    }

    // ディレクトリ内のアイテムを処理
    entries.forEach(entry => {
      const itemPath = path.join(dirPath, entry.name);
      let stats;
      
      try {
        stats = fs.statSync(itemPath);
      } catch (e) {
        console.warn(`Cannot stat ${itemPath}:`, e.message);
        return;
      }

      items.push({
        name: entry.name,
        isDirectory: entry.isDirectory(),
        path: (relativePath + '/' + entry.name).replace(/\/+/g, '/'),
        size: stats.size,
        mtime: stats.mtime,
      });
    });

    // ディレクトリを先に、ファイルを後にソート
    items.sort((a, b) => {
      if (a.name === '..') return -1;
      if (b.name === '..') return 1;
      if (a.isDirectory && !b.isDirectory) return -1;
      if (!a.isDirectory && b.isDirectory) return 1;
      return a.name.localeCompare(b.name);
    });

    const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ファイルブラウザー - ${relativePath || '/'}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      margin: 0;
      padding: 20px;
      background: #f8f9fa;
      color: #333;
    }
    .header {
      background: white;
      border-radius: 8px;
      padding: 20px;
      margin-bottom: 20px;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    .header h1 {
      margin: 0 0 10px 0;
      color: #4ECDC4;
    }
    .breadcrumb {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
      font-size: 14px;
    }
    .breadcrumb a {
      color: #4ECDC4;
      text-decoration: none;
      padding: 4px 8px;
      border-radius: 4px;
    }
    .breadcrumb a:hover {
      background: #f0f0f0;
    }
    .breadcrumb span {
      color: #666;
    }
    .file-list {
      background: white;
      border-radius: 8px;
      overflow: hidden;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    .file-item {
      display: flex;
      align-items: center;
      padding: 12px 20px;
      border-bottom: 1px solid #eee;
      text-decoration: none;
      color: #333;
      transition: background 0.2s;
    }
    .file-item:hover {
      background: #f8f9fa;
    }
    .file-item:last-child {
      border-bottom: none;
    }
    .file-icon {
      width: 24px;
      height: 24px;
      margin-right: 12px;
      flex-shrink: 0;
    }
    .file-info {
      flex: 1;
      min-width: 0;
    }
    .file-name {
      font-weight: 500;
      margin-bottom: 2px;
      word-break: break-all;
    }
    .file-details {
      font-size: 12px;
      color: #666;
    }
    .folder-icon {
      color: #4ECDC4;
    }
    .file-icon-default {
      color: #FF9F43;
    }
    .pdf-icon {
      color: #E74C3C;
    }
    .empty {
      text-align: center;
      padding: 40px;
      color: #666;
    }
    @media (max-width: 768px) {
      body { padding: 10px; }
      .header { padding: 15px; }
      .file-item { padding: 10px 15px; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>📁 ファイルブラウザー</h1>
    <div class="breadcrumb">
      ${breadcrumbs.map((crumb, index) => 
        index === breadcrumbs.length - 1 
          ? `<span>${crumb.name}</span>`
          : `<a href="${crumb.path}">${crumb.name}</a> <span>/</span>`
      ).join(' ')}
    </div>
  </div>
  
  <div class="file-list">
    ${items.length === 0 ? 
      '<div class="empty">このディレクトリは空です</div>' :
      items.map(item => `
        <a href="${item.path}" class="file-item">
          <div class="file-icon">
            ${item.name === '..' ? '⬅️' :
              item.isDirectory ? '📁' :
              item.name.toLowerCase().endsWith('.pdf') ? '📄' : '📄'}
          </div>
          <div class="file-info">
            <div class="file-name">${item.name}</div>
            <div class="file-details">
              ${item.name === '..' ? '親ディレクトリ' :
                item.isDirectory ? 'フォルダ' :
                `${formatFileSize(item.size)} • ${item.mtime.toLocaleDateString('ja-JP')}`}
            </div>
          </div>
        </a>
      `).join('')
    }
  </div>
</body>
</html>`;

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(html);
  });
}

// ファイルを送信
function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.stat(filePath, (err, stats) => {
    if (err) {
      sendError(res, 404, 'ファイルが見つかりません');
      return;
    }

    res.writeHead(200, {
      'Content-Type': mimeType,
      'Content-Length': stats.size,
      'Content-Disposition': `inline; filename="${path.basename(filePath)}"`,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600',
    });

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
    
    stream.on('error', (err) => {
      console.error('File stream error:', err);
      res.end();
    });
  });
}

// HTTPサーバーを作成
const server = http.createServer((req, res) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    res.end();
    return;
  }

  // 認証チェック
  if (!checkAuth(req)) {
    sendAuthRequired(res);
    return;
  }

  const parsedUrl = url.parse(req.url, true);
  let requestPath = decodeURIComponent(parsedUrl.pathname);

  // セキュリティ: パストラバーサル攻撃を防ぐ
  if (requestPath.includes('..') || requestPath.includes('\0')) {
    sendError(res, 400, '無効なパスです');
    return;
  }

  // ファイルパスを構築
  const fullPath = path.join(BASE_DIR, requestPath);

  fs.stat(fullPath, (err, stats) => {
    if (err) {
      sendError(res, 404, 'パスが見つかりません');
      return;
    }

    if (stats.isDirectory()) {
      // ディレクトリの場合はファイル一覧を表示
      sendDirectoryListing(res, fullPath, requestPath);
    } else if (stats.isFile()) {
      // ファイルの場合はファイルを送信
      sendFile(res, fullPath);
    } else {
      sendError(res, 400, '無効なファイルタイプです');
    }
  });
});

// サーバーを起動
server.listen(PORT, () => {
  console.log(`\nサーバーが起動しました！`);
  console.log(`URL: http://localhost:${PORT}`);
  console.log(`認証: ${USERNAME} / ${PASSWORD}\n`);
  console.log('停止するには Ctrl+C を押してください');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`エラー: ポート ${PORT} は既に使用されています`);
  } else {
    console.error('サーバーエラー:', err);
  }
  process.exit(1);
});