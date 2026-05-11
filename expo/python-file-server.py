#!/usr/bin/env python3
"""
認証付きPythonファイルサーバー
Windows Server 2019対応

使用方法:
python python-file-server.py 8080 "C:/path/to/files" admin password123
"""

import http.server
import socketserver
import os
import sys
import base64
import urllib.parse
from pathlib import Path

# 設定
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
BASE_DIR = sys.argv[2] if len(sys.argv) > 2 else os.getcwd()
USERNAME = sys.argv[3] if len(sys.argv) > 3 else 'admin'
PASSWORD = sys.argv[4] if len(sys.argv) > 4 else 'password'

print("=== 認証付きPythonファイルサーバー ===")
print(f"ポート: {PORT}")
print(f"ディレクトリ: {BASE_DIR}")
print(f"認証: {USERNAME} / {PASSWORD}")
print("=====================================")

class AuthHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)
    
    def do_GET(self):
        # 認証チェック
        if not self.check_auth():
            self.send_auth_required()
            return
        
        # 通常のGET処理
        super().do_GET()
    
    def check_auth(self):
        auth_header = self.headers.get('Authorization')
        if not auth_header:
            return False
        
        try:
            auth_type, credentials = auth_header.split(' ', 1)
            if auth_type.lower() != 'basic':
                return False
            
            decoded = base64.b64decode(credentials).decode('utf-8')
            username, password = decoded.split(':', 1)
            
            return username == USERNAME and password == PASSWORD
        except:
            return False
    
    def send_auth_required(self):
        self.send_response(401)
        self.send_header('WWW-Authenticate', 'Basic realm="File Server"')
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.end_headers()
        
        html = """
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
        """
        self.wfile.write(html.encode('utf-8'))
    
    def end_headers(self):
        # CORS対応
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        super().end_headers()

def run_server():
    try:
        with socketserver.TCPServer(("", PORT), AuthHTTPRequestHandler) as httpd:
            print(f"\nサーバーが起動しました！")
            print(f"URL: http://localhost:{PORT}")
            print(f"認証: {USERNAME} / {PASSWORD}\n")
            print("停止するには Ctrl+C を押してください")
            httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nサーバーを停止しています...")
        print("Pythonファイルサーバーが停止されました。")
    except OSError as e:
        if e.errno == 98:  # Address already in use
            print(f"エラー: ポート {PORT} は既に使用されています")
        else:
            print(f"サーバーエラー: {e}")

if __name__ == "__main__":
    # ディレクトリ存在確認
    if not os.path.exists(BASE_DIR):
        print(f"エラー: ディレクトリ '{BASE_DIR}' が見つかりません")
        sys.exit(1)
    
    run_server()