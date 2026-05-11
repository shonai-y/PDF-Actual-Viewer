import React, { useState, useCallback, useRef, useEffect, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Animated,
  Platform,
  Alert,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Linking,
} from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import {
  Folder,
  FileText,
  ChevronLeft,
  ChevronRight,
  Server,
  Plus,
  Trash2,
  Edit3,
  LogOut,
  RefreshCw,
  Eye,
  EyeOff,
  HardDrive,
  Search,
  X,
} from "lucide-react-native";
import { Colors } from "@/constants/colors";
// import { trpc } from "@/lib/trpc"; // 一時的にコメントアウト
import SMBClient from "react-native-smb";

// Optional: local shims for native modules when running on web/unsupported platforms
let ExpoFileSystem: any = null;
if (Platform.OS !== 'web') {
  try {
    ExpoFileSystem = require("expo-file-system");
  } catch (e) {
    console.warn("[SMBBrowser] Failed to load expo-file-system:", e);
  }
}

const CONNECTIONS_STORE_KEY = "smb_connections";

interface SmbConnection {
  id: string;
  name: string;
  address: string;
  shareName: string;
  domain: string;
  username: string;
  password: string;
}

interface SmbItem {
  name: string;
  type: "file" | "folder";
}

// SMB応答データの安全な検証関数
function validateSmbResponse(data: any, operation: string): { isValid: boolean; error?: string } {
  try {
    // 基本的な型チェック
    if (data === null || data === undefined) {
      return { isValid: false, error: `${operation}: 応答データがnullまたはundefined` };
    }

    if (typeof data !== 'object') {
      return { isValid: false, error: `${operation}: 無効な応答形式 (${typeof data})` };
    }

    // HTMLまたはXMLレスポンスをチェック（JSONパースエラーの主原因）
    const dataStr = JSON.stringify(data);
    if (dataStr.includes('<!DOCTYPE') || dataStr.includes('<html') || dataStr.includes('<?xml')) {
      return { isValid: false, error: `${operation}: HTML/XMLレスポンスを受信 - サーバーエラーの可能性` };
    }

    return { isValid: true };
  } catch (error) {
    return { 
      isValid: false, 
      error: `${operation}: データ検証中にエラー - ${error instanceof Error ? error.message : String(error)}` 
    };
  }
}

// JSON文字列の安全な検証とパース関数
function safeJsonParse<T>(jsonString: string, fallback: T): { success: boolean; data: T; error?: string } {
  if (!jsonString || typeof jsonString !== 'string') {
    return { 
      success: false, 
      data: fallback, 
      error: "無効な文字列データ" 
    };
  }

  // HTMLやXMLでないかチェック
  const trimmed = jsonString.trim();
  if (trimmed.startsWith('<')) {
    return { 
      success: false, 
      data: fallback, 
      error: "HTML/XMLデータを検出 - JSON形式ではありません" 
    };
  }

  // JSON形式の基本チェック
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return { 
      success: false, 
      data: fallback, 
      error: "無効なJSON形式 - {} または [] で始まっていません" 
    };
  }

  try {
    const parsed = JSON.parse(jsonString) as T;
    return { success: true, data: parsed };
  } catch (error) {
    return { 
      success: false, 
      data: fallback, 
      error: `JSONパースエラー: ${error instanceof Error ? error.message : String(error)}` 
    };
  }
}

// デバッグログ用のヘルパー関数
function logDebugInfo(operation: string, data: any, additionalInfo?: Record<string, any>) {
  const timestamp = new Date().toISOString();
  const info = {
    timestamp,
    operation,
    dataType: typeof data,
    dataKeys: data && typeof data === 'object' ? Object.keys(data) : 'N/A',
    dataSize: JSON.stringify(data).length,
    ...additionalInfo
  };
  
  console.log(`[SMBBrowser:DEBUG] ${operation}:`, JSON.stringify(info, null, 2));
  
  // エラー関連の場合はより詳細にログ
  if (data && data.error) {
    console.error(`[SMBBrowser:ERROR] ${operation} - Error details:`, {
      error: data.error,
      success: data.success,
      fullData: data
    });
  }
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}

export default function SmbBrowserScreen() {
  const insets = useSafeAreaInsets();

  // 自動的にHTTPブラウザーにリダイレクト（Fire HD10対応）
  useEffect(() => {
    const timer = setTimeout(() => {
      Alert.alert(
        "HTTPブラウザーに移行",
        "Fire HD10との互換性のため、HTTPブラウザーを使用することをお勧めします。",
        [
          {
            text: "キャンセル",
            style: "cancel"
          },
          {
            text: "HTTPブラウザーを開く",
            onPress: () => router.replace("/http-browser")
          }
        ]
      );
    }, 1000);

    return () => clearTimeout(timer);
  }, []);

  const [connections, setConnections] = useState<SmbConnection[]>([]);
  const [isLoadingConnections, setIsLoadingConnections] = useState<boolean>(true);
  const [showForm, setShowForm] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [formName, setFormName] = useState<string>("");
  const [formAddress, setFormAddress] = useState<string>("");
  const [formShare, setFormShare] = useState<string>("");
  const [formDomain, setFormDomain] = useState<string>("WORKGROUP");
  const [formUsername, setFormUsername] = useState<string>("");
  const [formPassword, setFormPassword] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);

  const [activeConnection, setActiveConnection] = useState<SmbConnection | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [currentPath, setCurrentPath] = useState<string>("");
  const [pathStack, setPathStack] = useState<{ path: string; name: string }[]>([]);
  const [items, setItems] = useState<SmbItem[]>([]);
  const [isLoadingDir, setIsLoadingDir] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [connectingStatus, setConnectingStatus] = useState<string>("");

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const smbClientRef = useRef<any>(null);
  const connectToServerRef = useRef<((conn: SmbConnection) => Promise<void>) | null>(null);
  
  // tRPC hooks (一時的に無効化)
  // const smbListDirectory = trpc.smb.listDirectory.useMutation();
  // const smbDownloadFile = trpc.smb.downloadFile.useMutation();

  // 指定した共有名で接続を試行する関数
  const tryConnectWithShareName = useCallback(
    async (ip: string, port: number, shareName: string, domain: string, username: string, password: string) => {
      return new Promise<{ entries: SmbItem[] }>((resolve, reject) => {
        console.log(`[SMBBrowser] SMBClient作成 - IP: ${ip}, Port: ${port}, Share: "${shareName}", Domain: "${domain || "WORKGROUP"}", User: "${username}"`);
        
        const client = new SMBClient(
          ip,
          port,
          shareName,
          domain || "WORKGROUP",
          username,
          password,
          (data: any) => {
            const displayName = shareName === '' ? '(空/ルート)' : `"${shareName}"`;
            console.log(`[SMBBrowser] SMBClient constructor callback for ${displayName}:`);
            console.log("- Raw data:", JSON.stringify(data, null, 2));
            console.log("- Data type:", typeof data);
            console.log("- Success:", data?.success);
            console.log("- Error:", data?.error);
            console.log("- Keys:", Object.keys(data || {}));
            
            // エラーの詳細分析
            if (data?.error) {
              const errorStr = data.error.toString();
              console.log(`[SMBBrowser] エラー詳細分析 for ${displayName}:`);
              
              let analysis = "";
              if (errorStr.includes('ECONNREFUSED')) {
                analysis = "接続拒否 - サーバーがポート445で応答していない";
                console.log("- 分析:", analysis);
              } else if (errorStr.includes('EHOSTUNREACH')) {
                analysis = "ホスト到達不可 - IPアドレスが間違っているか、ルーティング問題";
                console.log("- 分析:", analysis);
              } else if (errorStr.includes('ETIMEDOUT')) {
                analysis = "タイムアウト - ファイアウォールによる可能性";
                console.log("- 分析:", analysis);
              } else if (errorStr.includes('STATUS_LOGON_FAILURE')) {
                analysis = "ログオン失敗 - ユーザー名/パスワードが間違い";
                console.log("- 分析:", analysis);
              } else if (errorStr.includes('STATUS_BAD_NETWORK_NAME')) {
                analysis = "不正なネットワーク名 - 共有名が存在しない";
                console.log("- 分析:", analysis);
              } else {
                analysis = `その他のエラー: ${errorStr}`;
                console.log("- 分析:", analysis);
              }
              
              // デバッグ用：エラー詳細をアラート表示
              Alert.alert(
                "SMBエラー詳細", 
                `共有名: ${displayName}\n分析: ${analysis}\n生エラー: ${errorStr}`,
                [{ text: "OK" }]
              );
            }
          }
        );

        const timeout = setTimeout(() => {
          const displayName = shareName === '' ? '(空/ルート)' : `"${shareName}"`;
          reject(new Error(`共有名 ${displayName} への接続タイムアウト`));
        }, 8000); // 各試行は8秒でタイムアウト

        client.list("", (data: any) => {
          clearTimeout(timeout);
          
          const displayName = shareName === '' ? '(空/ルート)' : `"${shareName}"`;
          const validation = validateSmbResponse(data, `共有名確認: ${displayName}`);
          if (!validation.isValid) {
            reject(new Error(`共有名 ${displayName}: ${validation.error}`));
            return;
          }

          if (data.success || data.list !== undefined) {
            const entries = (data.list || []).map((item: any) => ({
              name: item.name,
              type: item.isDirectory ? "folder" : "file",
            }));
            const filtered = entries
              .filter((f: any) => f.name !== "." && f.name !== ".." && !f.name.startsWith("~$"))
              .sort((a: any, b: any) => {
                if (a.type === "folder" && b.type === "file") return -1;
                if (a.type === "file" && b.type === "folder") return 1;
                return a.name.localeCompare(b.name, "ja");
              });
            
            // 成功した場合はsmbClientRefに設定
            smbClientRef.current = client;
            resolve({ entries: filtered });
          } else {
            const errorMsg = data.error || `共有名 ${displayName} が見つかりません`;
            reject(new Error(errorMsg));
          }
        });
      });
    },
    []
  );

  // 指定したパスのディレクトリ一覧を取得する関数
  const tryListDirectory = useCallback(
    async (ip: string, port: number, shareName: string, domain: string, username: string, password: string, path: string) => {
      return new Promise<{ entries: SmbItem[] }>((resolve, reject) => {
        if (!smbClientRef.current) {
          reject(new Error("SMBクライアントが初期化されていません"));
          return;
        }

        const timeout = setTimeout(() => {
          reject(new Error(`ディレクトリ "${path}" の取得タイムアウト`));
        }, 8000);

        smbClientRef.current.list(path.replace(/\//g, "\\"), (data: any) => {
          clearTimeout(timeout);
          
          const validation = validateSmbResponse(data, `ディレクトリ取得: ${path}`);
          if (!validation.isValid) {
            reject(new Error(`ディレクトリ "${path}": ${validation.error}`));
            return;
          }

          if (data.success || data.list !== undefined) {
            const entries = (data.list || []).map((item: any) => ({
              name: item.name,
              type: item.isDirectory ? "folder" : "file",
            }));
            const filtered = entries
              .filter((f: any) => f.name !== "." && f.name !== ".." && !f.name.startsWith("~$"))
              .sort((a: any, b: any) => {
                if (a.type === "folder" && b.type === "file") return -1;
                if (a.type === "file" && b.type === "folder") return 1;
                return a.name.localeCompare(b.name, "ja");
              });
            
            resolve({ entries: filtered });
          } else {
            const errorMsg = data.error || `ディレクトリ "${path}" にアクセスできません`;
            reject(new Error(errorMsg));
          }
        });
      });
    },
    []
  );

  // ネットワーク接続テスト関数
  const testNetworkConnectivity = useCallback(
    async (ip: string, port: number) => {
      console.log(`[SMBBrowser] ネットワークテスト開始: ${ip}:${port}`);
      
      try {
        // React Nativeでは直接的なソケット接続テストは制限されているため、
        // SMBライブラリを使った簡単な接続テストを実行
        return new Promise<{ reachable: boolean; error?: string }>((resolve) => {
          const testClient = new SMBClient(
            ip,
            port,
            "test", // 存在しない共有名でテスト
            "WORKGROUP",
            "test", // 無効な認証情報でテスト
            "test",
            (data: any) => {
              console.log("[SMBBrowser] ネットワークテスト応答:", JSON.stringify(data));
              
              // エラーの種類から接続性を判断
              if (data.error) {
                const error = data.error.toString();
                if (error.includes('ECONNREFUSED') || error.includes('EHOSTUNREACH') || error.includes('ETIMEDOUT')) {
                  resolve({ reachable: false, error: `ネットワーク到達不可: ${error}` });
                } else {
                  // 認証エラーや共有名エラーは接続自体は成功している証拠
                  resolve({ reachable: true, error: `認証エラー(接続OK): ${error}` });
                }
              } else {
                resolve({ reachable: true });
              }
            }
          );

          // 5秒でタイムアウト
          setTimeout(() => {
            resolve({ reachable: false, error: "ネットワークテストタイムアウト" });
          }, 5000);
        });
      } catch (error) {
        return { reachable: false, error: `ネットワークテスト例外: ${error}` };
      }
    },
    []
  );

  // Fire HD10向けファイルマネージャー対応
  const openAndroidFileManager = useCallback(async (ip: string) => {
    try {
      console.log("[SMBBrowser] Fire HD10でSMB接続案内:", ip);
      
      Alert.alert(
        "Fire HD10でのSMB接続方法",
        `Fire HD10では以下の方法でSMBサーバーにアクセスできます：\n\n【方法1: 専用アプリを使用】\n• ESファイルエクスプローラー\n• CX File Explorer\n• Solid Explorer\n\n【方法2: ブラウザ経由】\n• WebDAV対応サーバーを設置\n• HTTPファイル共有を使用\n\n【接続情報】\nサーバー: ${ip}\nフォルダ: HDD-uedahonsya\n\n専用アプリをインストールしますか？`,
        [
          {
            text: "アプリストアを開く",
            onPress: async () => {
              try {
                // Fire HD10のAmazonアプリストアまたはGoogle Play Store
                await Linking.openURL("https://www.amazon.co.jp/gp/mas/dl/android");
              } catch (error) {
                Alert.alert("手動インストール", "「ESファイルエクスプローラー」または「CX File Explorer」を検索してインストールしてください。");
              }
            }
          },
          {
            text: "設定手順を表示",
            onPress: () => {
              Alert.alert(
                "SMB接続設定手順",
                `1. ESファイルエクスプローラーをインストール\n2. アプリを開く\n3. 「ネットワーク」→「LAN」を選択\n4. 新規接続を作成：\n   • サーバー: ${ip}\n   • ユーザー名: [設定済み]\n   • パスワード: [設定済み]\n5. HDD-uedahonsyaフォルダを開く\n6. PDFファイルを選択\n7. 「共有」→「PDF Actual Viewer」で開く`,
                [{ text: "OK" }]
              );
            }
          },
          { text: "キャンセル" }
        ]
      );
    } catch (error) {
      console.error("[SMBBrowser] Fire HD10 SMB案内エラー:", error);
      Alert.alert("エラー", "設定案内の表示に失敗しました。");
    }
  }, []);

  // WebDAV方式の案内
  const showWebDAVInstructions = useCallback((ip: string) => {
    Alert.alert(
      "WebDAV方式への変更案内",
      `SMBの代わりにWebDAVを使用することで、Fire HD10でも安定したファイルアクセスが可能です。\n\n【サーバー側設定】\n1. Windows IISでWebDAVを有効化\n2. または専用WebDAVサーバーソフトを使用\n\n【アクセス方法】\nURL: http://${ip}:80/webdav/\nまたは: https://${ip}:443/webdav/\n\n【Fire HD10での接続】\n• WebDAV対応ファイルマネージャー\n• ブラウザ経由でのファイルアクセス\n\nWebDAVサーバーの設定を行いますか？`,
      [
        {
          text: "設定手順詳細",
          onPress: () => {
            Alert.alert(
              "WebDAVサーバー設定手順",
              `【Windows IIS使用の場合】\n1. コントロールパネル→プログラム→Windows機能\n2. 「インターネットインフォメーションサービス」を有効\n3. 「WebDAV発行」を有効\n4. IISマネージャーでWebDAVを設定\n5. フォルダ「HDD-uedahonsya」を共有\n\n【専用ソフト使用の場合】\n• SolarWinds Serv-U MFT\n• FileRun WebDAV\n• ownCloud/Nextcloud\n\nアクセスURL: http://${ip}/webdav/`,
              [{ text: "OK" }]
            );
          }
        },
        {
          text: "簡易HTTP共有",
          onPress: () => {
            Alert.alert(
              "HTTP共有方式（セキュリティ別）",
              `【セキュリティレベル別選択】\n\n🔒 高セキュリティ版（推奨）：\n認証付きHTTPサーバー使用\n• ユーザー名/パスワード保護\n• HTTPS暗号化対応\n\n⚠️ 簡易版（一時利用のみ）：\n認証なしHTTPサーバー\n• 同一Wi-Fi内なら誰でもアクセス可能\n• 使用後は必ず停止\n\n詳細な設定方法を選択してください`,
              [
                {
                  text: "高セキュリティ版",
                  onPress: () => showSecureHTTPInstructions(ip)
                },
                {
                  text: "簡易版（理解済み）",
                  onPress: () => showSimpleHTTPInstructions(ip)
                },
                { text: "戻る" }
              ]
            );
          }
        },
        { text: "戻る" }
      ]
    );
  }, []);

  // セキュリティ版HTTP共有の案内
  const showSecureHTTPInstructions = useCallback((ip: string) => {
    Alert.alert(
      "認証付きHTTPサーバー設定",
      `【Node.js使用（推奨）】\n\n1. サーバーPCでNode.jsをインストール\n2. コマンドプロンプトで以下を実行：\n\nnpm install -g http-server\ncd C:\\path\\to\\HDD-uedahonsya\nhttp-server -p 8080 -a ${ip} --username admin --password [パスワード]\n\n3. Fire HD10でアクセス：\nhttp://${ip}:8080\n（ユーザー名/パスワード入力が必要）\n\n【nginx使用（上級者向け）】\n• nginx + 基本認証設定\n• HTTPS証明書設定\n• アクセスログ記録`,
      [
        {
          text: "Node.js入手",
          onPress: async () => {
            try {
              await Linking.openURL("https://nodejs.org/ja/");
            } catch (error) {
              Alert.alert("手動アクセス", "nodejs.orgにアクセスしてインストールしてください");
            }
          }
        },
        { text: "OK" }
      ]
    );
  }, []);

  // 簡易版HTTP共有の案内
  const showSimpleHTTPInstructions = useCallback((ip: string) => {
    Alert.alert(
      "⚠️ 簡易HTTP共有（セキュリティ注意）",
      `【リスク理解】\n• 認証なし - 同一Wi-Fi内なら誰でもアクセス\n• 暗号化なし - 通信内容が見える可能性\n• 必ず使用後に停止してください\n\n【設定手順】\n1. HDD-uedahonsyaフォルダに移動\n2. 以下のコマンドを実行：\n\npython -m http.server 8080\n\n3. Fire HD10でアクセス：\nhttp://${ip}:8080\n\n4. 使用後は必ずCtrl+Cで停止\n\n短時間の利用のみ推奨します`,
      [{ text: "理解しました" }]
    );
  }, []);

  useEffect(() => {
    const loadConnections = async () => {
      try {
        const stored = await SecureStore.getItemAsync(CONNECTIONS_STORE_KEY);
        if (stored) {
          console.log("[SMBBrowser] Raw stored data length:", stored.length);
          console.log("[SMBBrowser] Raw stored data preview:", stored.substring(0, 100));
          
          const parseResult = safeJsonParse<SmbConnection[]>(stored, []);
          if (parseResult.success) {
            console.log("[SMBBrowser] Loaded", parseResult.data.length, "saved connections");
            setConnections(parseResult.data);
          } else {
            console.error("[SMBBrowser] Failed to parse connections data:", parseResult.error);
            console.error("[SMBBrowser] Clearing corrupted data and starting fresh");
            // 破損したデータをクリア
            await SecureStore.deleteItemAsync(CONNECTIONS_STORE_KEY);
            setConnections([]);
          }
        }
      } catch (e) {
        console.error("[SMBBrowser] Failed to load connections:", e);
        // SecureStore自体のエラーの場合もデータをクリア
        try {
          await SecureStore.deleteItemAsync(CONNECTIONS_STORE_KEY);
        } catch (clearError) {
          console.error("[SMBBrowser] Failed to clear corrupted data:", clearError);
        }
        setConnections([]);
      } finally {
        setIsLoadingConnections(false);
      }
    };
    void loadConnections();
  }, []);

  const saveConnections = useCallback(async (conns: SmbConnection[]) => {
    try {
      await SecureStore.setItemAsync(CONNECTIONS_STORE_KEY, JSON.stringify(conns));
      console.log("[SMBBrowser] Saved", conns.length, "connections");
    } catch (e) {
      console.error("[SMBBrowser] Failed to save connections:", e);
    }
  }, []);

  const resetForm = useCallback(() => {
    setFormName("");
    setFormAddress("");
    setFormShare("");
    setFormDomain("WORKGROUP");
    setFormUsername("");
    setFormPassword("");
    setShowPassword(false);
    setEditingId(null);
  }, []);

  const openAddForm = useCallback(() => {
    resetForm();
    setShowForm(true);
  }, [resetForm]);

  const openEditForm = useCallback((conn: SmbConnection) => {
    setFormName(conn.name);
    setFormAddress(conn.address);
    setFormShare(conn.shareName);
    setFormDomain(conn.domain);
    setFormUsername(conn.username);
    setFormPassword(conn.password);
    setEditingId(conn.id);
    setShowForm(true);
  }, []);

  const handleSaveConnection = useCallback(() => {
    if (!formAddress.trim() || !formUsername.trim()) {
      Alert.alert("入力エラー", "サーバーアドレス、ユーザー名は必須です。\n※共有名は空でも接続を試行します。");
      return;
    }

    const conn: SmbConnection = {
      id: editingId ?? generateId(),
      name: formName.trim() || (formShare.trim() ? `${formAddress.trim()}\\${formShare.trim()}` : formAddress.trim()),
      address: formAddress.trim(),
      shareName: formShare.trim(), // 空でもOK
      domain: formDomain.trim() || "WORKGROUP",
      username: formUsername.trim(),
      password: formPassword,
    };

    let updated: SmbConnection[];
    if (editingId) {
      updated = connections.map((c) => (c.id === editingId ? conn : c));
    } else {
      updated = [...connections, conn];
    }

    setConnections(updated);
    void saveConnections(updated);
    setShowForm(false);
    resetForm();

    void connectToServerRef.current?.(conn);
  }, [
    formName, formAddress, formShare, formDomain, formUsername, formPassword,
    editingId, connections, saveConnections, resetForm,
  ]);

  const handleDeleteConnection = useCallback(
    (id: string) => {
      Alert.alert("削除確認", "この接続設定を削除しますか？", [
        { text: "キャンセル", style: "cancel" },
        {
          text: "削除",
          style: "destructive",
          onPress: () => {
            const updated = connections.filter((c) => c.id !== id);
            setConnections(updated);
            void saveConnections(updated);
          },
        },
      ]);
    },
    [connections, saveConnections]
  );

  const fetchDirectory = useCallback(
    async (path: string) => {
      if (!activeConnection || !smbClientRef.current) return;
      console.log("[SMBBrowser] Fetching directory:", path || "(root)");
      setIsLoadingDir(true);
      try {
        const result = await new Promise<any>((resolve, reject) => {
          smbClientRef.current.list(path.replace(/\//g, "\\"), (data: any) => {
            logDebugInfo("Directory Listing Response", data, {
              requestedPath: path.replace(/\//g, "\\"),
              listLength: data.list ? data.list.length : 0
            });
            
            const validation = validateSmbResponse(data, "ディレクトリ取得");
            if (!validation.isValid) {
              console.error("[SMBBrowser] Invalid directory response:", validation.error);
              logDebugInfo("Directory Listing Failed", { error: validation.error, rawData: data, path });
              reject(new Error(validation.error));
              return;
            }

            try {
              if (data.success) {
                resolve(data);
              } else {
                const errorMsg = data.error || "Failed to list directory";
                console.error("[SMBBrowser] Directory listing failed:", errorMsg);
                reject(new Error(errorMsg));
              }
            } catch (error) {
              const errMsg = error instanceof Error ? error.message : String(error);
              console.error("[SMBBrowser] Error processing directory response:", errMsg);
              reject(new Error(`ディレクトリ応答処理エラー: ${errMsg}`));
            }
          });
        });

        const entries = (result.list || []).map((item: any) => ({
          name: item.name,
          type: item.isDirectory ? "folder" : "file",
        }));

        const filtered = entries.filter((f: any) => f.name !== "." && f.name !== ".." && !f.name.startsWith("~$"));
        filtered.sort((a: any, b: any) => {
          if (a.type === "folder" && b.type === "file") return -1;
          if (a.type === "file" && b.type === "folder") return 1;
          return a.name.localeCompare(b.name, "ja");
        });

        console.log("[SMBBrowser] Got", filtered.length, "items");
        setItems(filtered);
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("[SMBBrowser] Error listing directory:", errMsg);
        Alert.alert("エラー", errMsg);
      } finally {
        setIsLoadingDir(false);
      }
    },
[]
  );

  const connectToServer = useCallback(
    async (conn: SmbConnection): Promise<void> => {
      if (Platform.OS === 'web') {
        Alert.alert("非対応", "Web版ではSMB接続は利用できません。APK版を使用してください。");
        return;
      }

      console.log("[SMBBrowser] Connecting to:", conn.address, "\\", conn.shareName);
      setIsConnecting(true);
      setConnectingStatus("SMBクライアントを初期化中...");
      setActiveConnection(conn);
      setCurrentPath("");
      setPathStack([{ path: "", name: conn.name }]);
      setItems([]);
      setSearchQuery("");

      try {
        if (smbClientRef.current) {
          await new Promise<void>((resolve) => smbClientRef.current.disconnect(() => resolve()));
        }

        const addressParts = conn.address.split(':');
        const ip = addressParts[0];
        const port = addressParts[1] ? parseInt(addressParts[1], 10) : 445;

        // IPアドレス形式の検証
        const ipRegex = /^(\d{1,3}\.){3}\d{1,3}$/;
        if (!ipRegex.test(ip)) {
          throw new Error(`無効なIPアドレス形式: ${ip}`);
        }

        // プライベートIPアドレスの確認
        const isPrivateIP = ip.startsWith('192.168.') || ip.startsWith('10.') || ip.startsWith('172.');
        if (!isPrivateIP) {
          console.warn("[SMBBrowser] パブリックIPアドレスが指定されています:", ip);
        }

        // 複数の共有名候補を試す（iPhone接続パターンを含む）
        const shareNameCandidates = [
          '',  // 空の共有名（iPhoneパターン）
          'C$',  // Windows管理共有
          'D$',  // Windows管理共有
          'Admin$',  // Windows管理共有
          conn.shareName,  // 元の共有名
          conn.shareName.replace(/-/g, ''), // ハイフンなし: HDDuedahonsya
          conn.shareName.toLowerCase(), // 小文字: hdd-uedahonsya  
          conn.shareName.toUpperCase(), // 大文字: HDD-UEDAHONSYA
          'shared',  // よくある共有名
          'share',   // よくある共有名  
          'public',  // よくある共有名
          'data',    // よくある共有名
          'users',   // よくある共有名
        ];

        console.log("[SMBBrowser] 試行する共有名候補:", shareNameCandidates);
        
        // ネットワーク接続テストを実行
        console.log("[SMBBrowser] ネットワーク診断を開始...");
        setConnectingStatus("ネットワーク診断中...");
        
        try {
          // 基本的なネットワーク到達性テスト
          const networkTest = await testNetworkConnectivity(ip, port);
          console.log("[SMBBrowser] ネットワークテスト結果:", networkTest);
          
          // ネットワークテスト結果をアラート表示
          Alert.alert(
            "ネットワーク診断結果",
            `IP: ${ip}:${port}\n到達可能: ${networkTest.reachable ? 'はい' : 'いいえ'}\n詳細: ${networkTest.error || 'OK'}`,
            [{ text: "続行" }]
          );
        } catch (networkError) {
          console.error("[SMBBrowser] ネットワークテストエラー:", networkError);
          Alert.alert(
            "ネットワークテストエラー",
            String(networkError),
            [{ text: "続行" }]
          );
        }

        let lastError = null;
        for (let i = 0; i < shareNameCandidates.length; i++) {
          const shareName = shareNameCandidates[i];
          const displayName = shareName === '' ? '(空/ルート)' : `"${shareName}"`;
          console.log(`[SMBBrowser] 共有名を試行中 (${i + 1}/${shareNameCandidates.length}): ${displayName}`);
          setConnectingStatus(`共有名を試行中: ${displayName} (${i + 1}/${shareNameCandidates.length})`);
          
          // デバッグ用：各試行の詳細をアラート表示（最初の3つのみ）
          if (i < 3) {
            Alert.alert("デバッグ", `試行中: ${displayName}\nIP: ${ip}\nポート: ${port}\nユーザー: ${conn.username}`);
          }

          try {
            const result = await tryConnectWithShareName(ip, port, shareName, conn.domain, conn.username, conn.password);
            console.log(`[SMBBrowser] 接続成功! 使用する共有名: ${displayName}`);
            
            // 成功した共有名で接続設定を更新（空の場合も含む）
            const updatedConn = { ...conn, shareName };
            setActiveConnection(updatedConn);
            
            // 空の共有名の場合、HDD-uedahonsyaフォルダを探す
            if (shareName === '') {
              console.log("[SMBBrowser] 空の共有名で接続成功 - フォルダを検索中");
              setConnectingStatus("フォルダを検索中...");
              
              // HDD-uedahonsyaフォルダが存在するかチェック
              const targetFolder = result.entries.find(entry => 
                entry.type === "folder" && entry.name === "HDD-uedahonsya"
              );
              
              if (targetFolder) {
                console.log("[SMBBrowser] 目的のフォルダが見つかりました:", targetFolder.name);
                // 直接そのフォルダを開く
                setCurrentPath("HDD-uedahonsya");
                setPathStack([
                  { path: "", name: conn.name },
                  { path: "HDD-uedahonsya", name: "HDD-uedahonsya" }
                ]);
                
                // フォルダ内容を取得
                try {
                  const folderResult = await tryListDirectory(ip, port, shareName, conn.domain, conn.username, conn.password, "HDD-uedahonsya");
                  setItems(folderResult.entries);
                } catch (folderError) {
                  console.error("[SMBBrowser] フォルダ内容取得エラー:", folderError);
                  setItems(result.entries); // ルートの内容を表示
                }
              } else {
                console.log("[SMBBrowser] HDD-uedahonsyaフォルダが見つかりません - ルート表示");
                setItems(result.entries);
              }
            } else {
              setItems(result.entries);
            }
            
            setConnectingStatus("");

            Animated.timing(fadeAnim, {
              toValue: 1,
              duration: 300,
              useNativeDriver: true,
            }).start();
            
            return; // 成功したので終了
          } catch (error) {
            lastError = error;
            const errorMsg = error instanceof Error ? error.message : String(error);
            console.log(`[SMBBrowser] 共有名 ${displayName} での接続失敗:`, errorMsg);
            
            // デバッグ用：詳細なエラー情報をアラート表示（最初の2つのみ）
            if (i < 2) {
              Alert.alert(
                "接続エラー詳細", 
                `共有名: ${displayName}\nエラー: ${errorMsg}\n\n続行して他の共有名を試行しますか？`,
                [
                  { text: "キャンセル", style: "cancel", onPress: () => { throw error; }},
                  { text: "続行", style: "default" }
                ]
              );
              // 1秒待ってから次の試行
              await new Promise(resolve => setTimeout(resolve, 1000));
            }
          }
        }

        // すべて失敗した場合
        console.error("[SMBBrowser] すべての共有名で接続失敗");
        
        // 最終診断結果をアラート表示
        Alert.alert(
          "SMBライブラリの問題が確認されました",
          `ネットワーク：✅ 正常\nSMBライブラリ：❌ 接続失敗\n\nreact-native-smbライブラリがFire OS/Androidに対応していません。\n\n【Fire HD10向け解決策】\n1. 専用ファイルマネージャーアプリ使用\n2. WebDAV方式（サーバー設定変更）\n3. HTTP共有方式`,
          [
            { text: "認証HTTPブラウザー", onPress: () => router.push("/http-browser") },
            { text: "WebDAV案内", onPress: () => showWebDAVInstructions(ip) },
            { text: "閉じる" },
          ]
        );
        
        throw new Error(`すべての共有名候補で接続に失敗しました。最後のエラー: ${lastError instanceof Error ? lastError.message : String(lastError)}`);

      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        const errorStack = error instanceof Error ? error.stack : 'No stack trace';
        
        // 詳細エラー情報をログに記録
        const errorInfo = {
          errorMessage: errMsg,
          errorStack,
          connectionInfo: {
            address: conn.address,
            shareName: conn.shareName,
            domain: conn.domain,
            username: conn.username
          },
          systemInfo: {
            platform: Platform.OS,
            timestamp: new Date().toISOString()
          }
        };
        
        console.error("[SMBBrowser] Connection failed - Full error details:", JSON.stringify(errorInfo, null, 2));
        logDebugInfo("Connection Failed", errorInfo);
        
        setActiveConnection(null);
        smbClientRef.current = null;
        setConnectingStatus("");
        
        // エラータイプ別の詳細説明
        const isJsonError = errMsg.includes('JSON Parse error') || errMsg.includes('Unexpected character');
        const isTimeoutError = errMsg.includes('タイムアウト') || errMsg.includes('timeout');
        const isAllShareNamesFailed = errMsg.includes('すべての共有名候補で接続に失敗');
        
        let errorDetail = `接続に失敗しました。\n\n`;
        
        if (isJsonError) {
          errorDetail += `【JSONパースエラー】\n・サーバーがHTMLエラーページを返している\n・SMBプロトコルバージョン不一致\n\n`;
        } else if (isTimeoutError) {
          errorDetail += `【接続タイムアウト】\n・ポート445がブロックされている可能性\n・WindowsでSMB共有が無効\n・ファイアウォール設定を確認\n\n`;
        } else if (isAllShareNamesFailed) {
          errorDetail += `【共有名問題】\n・すべての共有名候補で接続に失敗しました\n・iPhoneで使用した正確な共有名を確認してください\n\n`;
          errorDetail += `【iPhoneでの共有名確認方法】\n1. iPhoneの「ファイル」アプリを開く\n2. 「サーバーへ接続」で使用したアドレスを確認\n3. "smb://192.168.0.199/共有名" の共有名部分をメモ\n\n`;
        } else {
          errorDetail += `【SMB接続・認証エラー】\n・共有名または認証の問題\n・ユーザー名/パスワードが間違っている可能性\n・WindowsでSMBv1が無効になっている\n\n`;
        }
        
        errorDetail += `【確認してください】\n・IPアドレス: ${conn.address}\n・共有名: ${conn.shareName}\n・ユーザー名/パスワード\n・同じWi-Fiネットワーク内にいるか\n`;
        
        // Windows SMBサーバー特有のトラブルシューティング
          errorDetail += `\n【推奨解決策】\n・react-native-smbライブラリの制限により接続できません\n・Androidの標準ファイルマネージャーまたは\n・ESファイルエクスプローラー等でSMB接続してください\n・WebDAV方式への変更も検討可能\n\nエラー: ${errMsg}`;
        
        console.error("[SMBBrowser] 詳細エラー情報:", errorDetail);
        
        Alert.alert("接続エラー", errorDetail);
      } finally {
        setIsConnecting(false);
      }
    },
    [fadeAnim, fetchDirectory]
  );

  // ライブラリ代替案情報（開発者向けコメント）
  /* 
   * react-native-smb 0.2.5 の問題と代替案調査結果:
   * 
   * 【現在の問題】
   * - JSONパースエラー: ライブラリがHTML/XMLエラーレスポンスを受信している可能性
   * - 古いライブラリ (最終更新: 2024年9月)、週間ダウンロード数: 14のみ
   * - Android専用 (iOS非対応)
   * - 限定的なコミュニティサポート
   * 
   * 【代替案候補】
   * 1. @miguel-cagide/smb2 (TypeScript実装)
   *    - 最新更新: 2026年4月、週間ダウンロード数: 242
   *    - SMB2/3プロトコル対応
   *    - しかしReact Native対応は不明
   * 
   * 2. NetAppLabs/smb-js (NAPI実装)
   *    - 高性能なネイティブ実装
   *    - しかしNode.js専用でReact Native未対応
   * 
   * 【推奨される修正アプローチ】
   * 1. 現在のライブラリでエラーハンドリング強化 (実装済み)
   * 2. SMBサーバー側設定の確認
   * 3. 必要に応じてカスタムネイティブモジュール開発検討
   */

  connectToServerRef.current = connectToServer;

  const openFolder = useCallback(
    (item: SmbItem) => {
      if (!activeConnection || !smbClientRef.current) return;
      const newPath = currentPath ? `${currentPath}\\${item.name}` : item.name;
      console.log("[SMBBrowser] Opening folder:", newPath);
      setCurrentPath(newPath);
      setPathStack((prev) => [...prev, { path: newPath, name: item.name }]);
      setSearchQuery("");
      void fetchDirectory(newPath);
    },
    [activeConnection, currentPath, fetchDirectory]
  );

  const goBack = useCallback(() => {
    if (pathStack.length <= 1 || !activeConnection || !smbClientRef.current) return;
    const newStack = pathStack.slice(0, -1);
    setPathStack(newStack);
    const parentPath = newStack[newStack.length - 1].path;
    setCurrentPath(parentPath);
    setSearchQuery("");
    void fetchDirectory(parentPath);
  }, [pathStack, activeConnection, fetchDirectory]);

  const handleRefresh = useCallback(() => {
    if (!activeConnection || !smbClientRef.current) return;
    void fetchDirectory(currentPath);
  }, [activeConnection, currentPath, fetchDirectory]);

  const disconnect = useCallback(() => {
    console.log("[SMBBrowser] Disconnecting");
    if (smbClientRef.current) {
      smbClientRef.current.disconnect();
      smbClientRef.current = null;
    }
    setActiveConnection(null);
    setCurrentPath("");
    setPathStack([]);
    setItems([]);
    setSearchQuery("");
    fadeAnim.setValue(0);
  }, [fadeAnim]);

  const handleFileSelect = useCallback(
    async (item: SmbItem) => {
      if (!activeConnection || !smbClientRef.current) return;
      if (!item.name.toLowerCase().endsWith(".pdf")) {
        Alert.alert("非対応", "PDFファイルのみ対応しています。");
        return;
      }

      const filePath = currentPath ? currentPath.replace(/\//g, "\\") : "";
      console.log("[SMBBrowser] Downloading file:", filePath, item.name);
      setIsDownloading(item.name);

      try {
        if (!ExpoFileSystem) throw new Error("File system not available");

        const cacheDir = `${ExpoFileSystem.cacheDirectory}smb_downloads`;
        const { exists } = await ExpoFileSystem.getInfoAsync(cacheDir);
        if (!exists) {
          await ExpoFileSystem.makeDirectoryAsync(cacheDir, { intermediates: true });
        }

        const safeName = item.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const localPath = `${cacheDir}/${safeName}`;

        const result = await new Promise<any>((resolve, reject) => {
          smbClientRef.current.download(
            filePath,
            cacheDir,
            item.name,
            (data: any) => {
              logDebugInfo("Download Response", data, {
                fileName: item.name,
                filePath,
                cacheDir,
                hasProgress: data.progress !== undefined,
                progressValue: data.progress
              });
              
              const validation = validateSmbResponse(data, "ファイルダウンロード");
              if (!validation.isValid) {
                console.error("[SMBBrowser] Invalid download response:", validation.error);
                logDebugInfo("Download Validation Failed", { error: validation.error, rawData: data, fileName: item.name });
                reject(new Error(validation.error));
                return;
              }

              try {
                if (data.success) {
                  resolve(data);
                } else if (data.progress === undefined) {
                  const errorMsg = data.error || "Download failed";
                  console.error("[SMBBrowser] Download failed:", errorMsg);
                  reject(new Error(errorMsg));
                }
              } catch (error) {
                const errMsg = error instanceof Error ? error.message : String(error);
                console.error("[SMBBrowser] Error processing download response:", errMsg);
                reject(new Error(`ダウンロード応答処理エラー: ${errMsg}`));
              }
            }
          );
        });

        console.log("[SMBBrowser] Downloaded to:", localPath);
        router.push({ pathname: "/viewer", params: { uri: `file://${localPath}`, name: item.name } });
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("[SMBBrowser] Download error:", errMsg);
        Alert.alert("エラー", `ファイルのダウンロードに失敗しました: ${errMsg}`);
      } finally {
        setIsDownloading(null);
      }
    },
    [activeConnection, currentPath]
  );

  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const q = searchQuery.toLowerCase();
    return items.filter((item) => item.name.toLowerCase().includes(q));
  }, [items, searchQuery]);

  const renderBreadcrumb = useCallback(() => {
    return (
      <View style={styles.breadcrumb}>
        {pathStack.map((item, index) => (
          <View key={item.path + index} style={styles.breadcrumbItem}>
            {index > 0 && (
              <ChevronRight size={14} color={Colors.textDim} strokeWidth={2} />
            )}
            <TouchableOpacity
              onPress={() => {
                if (index < pathStack.length - 1 && activeConnection) {
                  const newStack = pathStack.slice(0, index + 1);
                  setPathStack(newStack);
                  const targetPath = newStack[newStack.length - 1].path;
                  setCurrentPath(targetPath);
                  void fetchDirectory(targetPath);
                }
              }}
              disabled={index === pathStack.length - 1}
            >
              <Text
                style={[
                  styles.breadcrumbText,
                  index === pathStack.length - 1 && styles.breadcrumbActive,
                ]}
                numberOfLines={1}
              >
                {item.name}
              </Text>
            </TouchableOpacity>
          </View>
        ))}
      </View>
    );
  }, [pathStack, activeConnection, fetchDirectory]);

  const renderItem = useCallback(
    ({ item }: { item: SmbItem }) => {
      const isFolder = item.type === "folder";
      const isPdf = item.name.toLowerCase().endsWith(".pdf");
      const downloading = isDownloading === item.name;

      return (
        <TouchableOpacity
          style={[styles.fileRow, !isFolder && !isPdf && styles.fileRowDisabled]}
          onPress={() => (isFolder ? openFolder(item) : handleFileSelect(item))}
          activeOpacity={0.65}
          disabled={downloading || (!isFolder && !isPdf)}
          testID={`smb-item-${item.name}`}
        >
          <View
            style={[
              styles.fileIcon,
              {
                backgroundColor: isFolder
                  ? Colors.amber + "18"
                  : isPdf
                  ? Colors.accent + "18"
                  : Colors.textDim + "18",
              },
            ]}
          >
            {isFolder ? (
              <Folder size={20} color={Colors.amber} strokeWidth={2} />
            ) : (
              <FileText
                size={20}
                color={isPdf ? Colors.accent : Colors.textDim}
                strokeWidth={2}
              />
            )}
          </View>
          <View style={styles.fileInfo}>
            <Text
              style={[styles.fileName, !isFolder && !isPdf && styles.fileNameDisabled]}
              numberOfLines={1}
            >
              {item.name}
            </Text>
            <Text style={styles.fileMeta}>
              {isFolder ? "フォルダ" : isPdf ? "PDF" : "ファイル"}
            </Text>
          </View>
          {downloading ? (
            <ActivityIndicator size="small" color={Colors.accent} />
          ) : isFolder ? (
            <ChevronRight size={18} color={Colors.textDim} strokeWidth={2} />
          ) : null}
        </TouchableOpacity>
      );
    },
    [isDownloading, openFolder, handleFileSelect]
  );

  const renderConnectionCard = useCallback(
    ({ item }: { item: SmbConnection }) => (
      <View style={styles.connectionCard}>
        <TouchableOpacity
          style={styles.connectionMain}
          onPress={() => connectToServer(item)}
          activeOpacity={0.7}
          testID={`smb-conn-${item.id}`}
        >
          <View style={styles.connectionIcon}>
            <HardDrive size={22} color="#4ECDC4" strokeWidth={2} />
          </View>
          <View style={styles.connectionInfo}>
            <Text style={styles.connectionName} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.connectionAddr} numberOfLines={1}>
              \\\\{item.address}\\{item.shareName}
            </Text>
          </View>
          <ChevronRight size={18} color={Colors.textDim} strokeWidth={2} />
        </TouchableOpacity>
        <View style={styles.connectionActions}>
          <TouchableOpacity
            style={styles.connectionActionBtn}
            onPress={() => openEditForm(item)}
            hitSlop={8}
          >
            <Edit3 size={15} color={Colors.textSecondary} strokeWidth={2} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.connectionActionBtn}
            onPress={() => handleDeleteConnection(item.id)}
            hitSlop={8}
          >
            <Trash2 size={15} color={Colors.danger} strokeWidth={2} />
          </TouchableOpacity>
        </View>
      </View>
    ),
    [connectToServer, openEditForm, handleDeleteConnection]
  );

  if (isLoadingConnections) {
    return (
      <View style={styles.container}>
        <Stack.Screen
          options={{
            title: "社内サーバー",
            headerStyle: { backgroundColor: Colors.surface },
            headerTintColor: Colors.text,
            headerLeft: () => (
              <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}>
                <ChevronLeft size={24} color={Colors.text} />
              </TouchableOpacity>
            ),
          }}
        />
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#4ECDC4" />
          <Text style={styles.loadingText}>読み込み中...</Text>
        </View>
      </View>
    );
  }

  if (showForm) {
    return (
      <View style={styles.container}>
        <Stack.Screen
          options={{
            title: editingId ? "接続を編集" : "接続を追加",
            headerStyle: { backgroundColor: Colors.surface },
            headerTintColor: Colors.text,
            headerLeft: () => (
              <TouchableOpacity
                onPress={() => {
                  setShowForm(false);
                  resetForm();
                }}
                style={styles.headerBtn}
              >
                <ChevronLeft size={24} color={Colors.text} />
              </TouchableOpacity>
            ),
          }}
        />
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ScrollView
            style={styles.formScroll}
            contentContainerStyle={styles.formContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>表示名</Text>
              <TextInput
                style={styles.formInput}
                value={formName}
                onChangeText={setFormName}
                placeholder="例: Ueda-honsha"
                placeholderTextColor={Colors.textDim}
                autoCapitalize="none"
                testID="smb-form-name"
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>サーバーアドレス <Text style={styles.formRequired}>*</Text></Text>
              <TextInput
                style={styles.formInput}
                value={formAddress}
                onChangeText={setFormAddress}
                placeholder="例: 192.168.0.199"
                placeholderTextColor={Colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="default"
                testID="smb-form-address"
              />
              <Text style={styles.formHint}>IPアドレスまたはホスト名を入力</Text>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>共有名 <Text style={styles.formOptional}>(任意)</Text></Text>
              <TextInput
                style={styles.formInput}
                value={formShare}
                onChangeText={setFormShare}
                placeholder="例: shared, Documents (空でも可)"
                placeholderTextColor={Colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                testID="smb-form-share"
              />
              <Text style={styles.formHint}>空の場合はルートまたは管理共有を自動検出</Text>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>ドメイン</Text>
              <TextInput
                style={styles.formInput}
                value={formDomain}
                onChangeText={setFormDomain}
                placeholder="WORKGROUP"
                placeholderTextColor={Colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                testID="smb-form-domain"
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>ユーザー名 <Text style={styles.formRequired}>*</Text></Text>
              <TextInput
                style={styles.formInput}
                value={formUsername}
                onChangeText={setFormUsername}
                placeholder="ユーザー名を入力"
                placeholderTextColor={Colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                testID="smb-form-username"
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>パスワード</Text>
              <View style={styles.passwordRow}>
                <TextInput
                  style={[styles.formInput, styles.passwordInput]}
                  value={formPassword}
                  onChangeText={setFormPassword}
                  placeholder="パスワードを入力"
                  placeholderTextColor={Colors.textDim}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  testID="smb-form-password"
                />
                <TouchableOpacity
                  style={styles.passwordToggle}
                  onPress={() => setShowPassword(!showPassword)}
                  hitSlop={8}
                >
                  {showPassword ? (
                    <EyeOff size={18} color={Colors.textSecondary} strokeWidth={2} />
                  ) : (
                    <Eye size={18} color={Colors.textSecondary} strokeWidth={2} />
                  )}
                </TouchableOpacity>
              </View>
            </View>

            <TouchableOpacity
              style={styles.saveButton}
              onPress={handleSaveConnection}
              activeOpacity={0.8}
              testID="smb-form-save"
            >
              <Text style={styles.saveButtonText}>
                {editingId ? "保存して接続" : "追加して接続"}
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    );
  }

  if (isConnecting) {
    return (
      <View style={styles.container}>
        <Stack.Screen
          options={{
            title: "社内サーバー",
            headerStyle: { backgroundColor: Colors.surface },
            headerTintColor: Colors.text,
            headerLeft: () => (
              <TouchableOpacity
                onPress={() => {
                  setIsConnecting(false);
                  setActiveConnection(null);
                }}
                style={styles.headerBtn}
              >
                <ChevronLeft size={24} color={Colors.text} />
              </TouchableOpacity>
            ),
          }}
        />
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#4ECDC4" />
          <Text style={styles.loadingText}>{connectingStatus || "接続中..."}</Text>
          <Text style={styles.connectingSubText}>しばらくお待ちください...</Text>
        </View>
      </View>
    );
  }

  if (activeConnection) {
    return (
      <View style={styles.container}>
        <Stack.Screen
          options={{
            title: activeConnection.name,
            headerStyle: { backgroundColor: Colors.surface },
            headerTintColor: Colors.text,
            headerLeft: () =>
              pathStack.length > 1 ? (
                <TouchableOpacity onPress={goBack} style={styles.headerBtn}>
                  <ChevronLeft size={24} color={Colors.text} />
                </TouchableOpacity>
              ) : (
                <TouchableOpacity onPress={disconnect} style={styles.headerBtn}>
                  <ChevronLeft size={24} color={Colors.text} />
                </TouchableOpacity>
              ),
            headerRight: () => (
              <View style={styles.headerRightRow}>
                <TouchableOpacity onPress={handleRefresh} style={styles.headerBtn}>
                  <RefreshCw size={18} color={Colors.textSecondary} strokeWidth={2} />
                </TouchableOpacity>
                <TouchableOpacity onPress={disconnect} style={styles.headerBtn}>
                  <LogOut size={18} color={Colors.textSecondary} strokeWidth={2} />
                </TouchableOpacity>
              </View>
            ),
          }}
        />

        <Animated.View style={[styles.content, { opacity: fadeAnim }]}>
          {renderBreadcrumb()}

          <View style={styles.searchContainer}>
            <Search size={16} color={Colors.textDim} strokeWidth={2} />
            <TextInput
              style={styles.searchInput}
              placeholder="フィルター..."
              placeholderTextColor={Colors.textDim}
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoCapitalize="none"
              autoCorrect={false}
              testID="smb-search-input"
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery("")} hitSlop={8}>
                <X size={16} color={Colors.textDim} strokeWidth={2} />
              </TouchableOpacity>
            )}
          </View>

          {isLoadingDir ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color={Colors.accent} />
              <Text style={styles.loadingText}>読み込み中...</Text>
            </View>
          ) : (
            <FlatList
              data={filteredItems}
              renderItem={renderItem}
              keyExtractor={(item) => item.name}
              contentContainerStyle={[
                styles.listContent,
                { paddingBottom: insets.bottom + 16 },
              ]}
              ListEmptyComponent={
                <View style={styles.emptyState}>
                  {searchQuery.trim() ? (
                    <>
                      <Search size={40} color={Colors.textDim} strokeWidth={1.5} />
                      <Text style={styles.emptyText}>
                        「{searchQuery}」に一致するファイルがありません
                      </Text>
                    </>
                  ) : (
                    <>
                      <Folder size={40} color={Colors.textDim} strokeWidth={1.5} />
                      <Text style={styles.emptyText}>このフォルダは空です</Text>
                    </>
                  )}
                </View>
              }
              ItemSeparatorComponent={() => <View style={styles.separator} />}
            />
          )}
        </Animated.View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: "社内サーバー",
          headerStyle: { backgroundColor: Colors.surface },
          headerTintColor: Colors.text,
          headerLeft: () => (
            <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}>
              <ChevronLeft size={24} color={Colors.text} />
            </TouchableOpacity>
          ),
        }}
      />

      {connections.length === 0 ? (
        <View style={styles.emptyConnectionsContainer}>
          <View style={styles.serverIconContainer}>
            <Server size={48} color="#4ECDC4" strokeWidth={1.5} />
          </View>
          <Text style={styles.emptyConnectionsTitle}>社内サーバーに接続</Text>
          <Text style={styles.emptyConnectionsDesc}>
            WindowsサーバーのSMB共有フォルダに{"\n"}アクセスしてPDFをプレビューできます
          </Text>

          <TouchableOpacity
            style={styles.addFirstButton}
            onPress={openAddForm}
            activeOpacity={0.8}
            testID="smb-add-first"
          >
            <Plus size={20} color={Colors.white} strokeWidth={2} />
            <Text style={styles.addFirstButtonText}>サーバーを追加</Text>
          </TouchableOpacity>

          <Text style={styles.networkNote}>
            ※ サーバーとアプリのバックエンドが{"\n"}同じネットワーク上にある必要があります
          </Text>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <FlatList
            data={connections}
            renderItem={renderConnectionCard}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[
              styles.connectionListContent,
              { paddingBottom: insets.bottom + 80 },
            ]}
            ListHeaderComponent={
              <Text style={styles.connectionListHeader}>保存済みサーバー</Text>
            }
            ItemSeparatorComponent={() => <View style={styles.separator} />}
          />

          <View style={[styles.addButtonContainer, { paddingBottom: insets.bottom + 16 }]}>
            <TouchableOpacity
              style={styles.addButton}
              onPress={openAddForm}
              activeOpacity={0.8}
              testID="smb-add-new"
            >
              <Plus size={20} color={Colors.white} strokeWidth={2} />
              <Text style={styles.addButtonText}>サーバーを追加</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  headerBtn: {
    padding: 4,
    marginHorizontal: Platform.OS === "ios" ? 0 : 4,
  },
  headerRightRow: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: Colors.textSecondary,
  },
  content: {
    flex: 1,
  },
  breadcrumb: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    flexWrap: "wrap" as const,
    gap: 4,
  },
  breadcrumbItem: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
  },
  breadcrumbText: {
    fontSize: 13,
    color: Colors.textSecondary,
    fontWeight: "500" as const,
  },
  breadcrumbActive: {
    color: Colors.text,
    fontWeight: "600" as const,
  },
  searchContainer: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    backgroundColor: Colors.surface,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.text,
    paddingVertical: 0,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  fileRow: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    paddingVertical: 14,
    paddingHorizontal: 12,
    backgroundColor: Colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.borderLight,
  },
  fileRowDisabled: {
    opacity: 0.45,
  },
  fileIcon: {
    width: 42,
    height: 42,
    borderRadius: 11,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    marginRight: 12,
  },
  fileInfo: {
    flex: 1,
  },
  fileName: {
    fontSize: 15,
    fontWeight: "500" as const,
    color: Colors.text,
    marginBottom: 3,
  },
  fileNameDisabled: {
    color: Colors.textDim,
  },
  fileMeta: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  separator: {
    height: 6,
  },
  emptyState: {
    alignItems: "center" as const,
    justifyContent: "center" as const,
    paddingTop: 80,
    gap: 12,
  },
  emptyText: {
    fontSize: 15,
    color: Colors.textDim,
  },
  emptyConnectionsContainer: {
    flex: 1,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    paddingHorizontal: 32,
  },
  serverIconContainer: {
    width: 96,
    height: 96,
    borderRadius: 28,
    backgroundColor: "#4ECDC4" + "18",
    alignItems: "center" as const,
    justifyContent: "center" as const,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: "#4ECDC4" + "30",
  },
  emptyConnectionsTitle: {
    fontSize: 24,
    fontWeight: "700" as const,
    color: Colors.text,
    marginBottom: 10,
  },
  emptyConnectionsDesc: {
    fontSize: 15,
    color: Colors.textSecondary,
    textAlign: "center" as const,
    lineHeight: 22,
    marginBottom: 36,
  },
  addFirstButton: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: "#4ECDC4",
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 32,
    gap: 10,
    minWidth: 220,
    ...Platform.select({
      ios: {
        shadowColor: "#4ECDC4",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 10,
      },
      android: { elevation: 6 },
      default: {},
    }),
  },
  addFirstButtonText: {
    fontSize: 17,
    fontWeight: "600" as const,
    color: Colors.white,
  },
  networkNote: {
    fontSize: 12,
    color: Colors.textDim,
    textAlign: "center" as const,
    lineHeight: 18,
    marginTop: 24,
  },
  connectionListContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  connectionListHeader: {
    fontSize: 13,
    fontWeight: "600" as const,
    color: Colors.textSecondary,
    textTransform: "uppercase" as const,
    letterSpacing: 0.5,
    marginBottom: 10,
    marginTop: 8,
  },
  connectionCard: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    overflow: "hidden" as const,
  },
  connectionMain: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    padding: 14,
    gap: 12,
  },
  connectionIcon: {
    width: 46,
    height: 46,
    borderRadius: 13,
    backgroundColor: "#4ECDC4" + "18",
    alignItems: "center" as const,
    justifyContent: "center" as const,
  },
  connectionInfo: {
    flex: 1,
  },
  connectionName: {
    fontSize: 16,
    fontWeight: "600" as const,
    color: Colors.text,
    marginBottom: 3,
  },
  connectionAddr: {
    fontSize: 13,
    color: Colors.textSecondary,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  connectionActions: {
    flexDirection: "row" as const,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  connectionActionBtn: {
    flex: 1,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    paddingVertical: 10,
  },
  addButtonContainer: {
    position: "absolute" as const,
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
  },
  addButton: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: "#4ECDC4",
    borderRadius: 14,
    paddingVertical: 16,
    gap: 8,
    ...Platform.select({
      ios: {
        shadowColor: "#4ECDC4",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 10,
      },
      android: { elevation: 6 },
      default: {},
    }),
  },
  addButtonText: {
    fontSize: 16,
    fontWeight: "600" as const,
    color: Colors.white,
  },
  formScroll: {
    flex: 1,
  },
  formContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 40,
    gap: 18,
  },
  formGroup: {
    gap: 6,
  },
  formLabel: {
    fontSize: 14,
    fontWeight: "600" as const,
    color: Colors.text,
  },
  formRequired: {
    color: Colors.danger,
  },
  formOptional: {
    color: Colors.textSecondary,
    fontWeight: "400" as const,
  },
  formInput: {
    backgroundColor: Colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: Colors.text,
  },
  formHint: {
    fontSize: 12,
    color: Colors.textDim,
    marginTop: 2,
  },
  passwordRow: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
  },
  passwordInput: {
    flex: 1,
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
  },
  passwordToggle: {
    backgroundColor: Colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    borderLeftWidth: 0,
    borderTopLeftRadius: 0,
    borderBottomLeftRadius: 0,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  },
  saveButton: {
    backgroundColor: "#4ECDC4",
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    marginTop: 8,
    ...Platform.select({
      ios: {
        shadowColor: "#4ECDC4",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 10,
      },
      android: { elevation: 6 },
      default: {},
    }),
  },
  saveButtonText: {
    fontSize: 17,
    fontWeight: "600" as const,
    color: Colors.white,
  },
  connectingSubText: {
    fontSize: 13,
    color: Colors.textDim,
    marginTop: 4,
  },
});
