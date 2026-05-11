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
  Modal,
} from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import * as ExpoFileSystem from "expo-file-system";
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
  Globe,
  Search,
  X,
  Shield,
  Wifi,
} from "lucide-react-native";
import { Colors } from "@/constants/colors";

const HTTP_CONNECTIONS_STORE_KEY = "http_connections";

interface HttpConnection {
  id: string;
  name: string;
  address: string;
  port: number;
  protocol: "http" | "https";
  basePath: string;
  username: string;
  password: string;
  useAuth: boolean;
}

interface HttpItem {
  name: string;
  type: "file" | "folder";
  size?: number;
  lastModified?: string;
  url: string;
}

function normalizeBasePath(basePath: string): string {
  const trimmed = (basePath || "").trim();
  if (!trimmed) return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function buildHttpUrl(conn: HttpConnection, path: string): string {
  const basePath = normalizeBasePath(conn.basePath);
  const rawPath = `${basePath}${path || ""}`;
  // encodeURI keeps "/" separators and existing %xx sequences, while encoding spaces/unicode.
  const safePath = encodeURI(rawPath);
  return `${conn.protocol}://${conn.address}:${conn.port}${safePath}`;
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}

// Basic Auth認証ヘッダー生成
function createAuthHeader(username: string, password: string): string {
  const credentials = btoa(`${username}:${password}`);
  return `Basic ${credentials}`;
}

// HTTPレスポンスからファイル一覧を解析
async function parseDirectoryListing(response: Response): Promise<HttpItem[]> {
  const text = await response.text();
  const items: HttpItem[] = [];
  
  try {
    // JSON形式の場合
    const jsonData = JSON.parse(text);
    if (jsonData.items || jsonData.files) {
      return (jsonData.items || jsonData.files).map((item: any) => ({
        name: item.name,
        type: item.type || (item.isDirectory ? "folder" : "file"),
        size: item.size,
        lastModified: item.lastModified,
        url: item.url || item.name,
      }));
    }
  } catch {
    // HTMLの場合、正規表現でリンクを抽出
    const linkRegex = /<a\s+[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([^<]+)<\/a>/gi;
    let match;
    
    while ((match = linkRegex.exec(text)) !== null) {
      const href = match[1];
      const name = match[2].trim();
      
      // 親ディレクトリリンクや無効なリンクをスキップ
      if (!href || !name || name === '../' || name === './' || href === '../') {
        continue;
      }
      
      const isFolder = href.endsWith('/') || name.endsWith('/');
      const cleanName = name.replace(/\/$/, '');
      
      if (cleanName && !cleanName.includes('..')) {
        items.push({
          name: cleanName,
          type: isFolder ? "folder" : "file",
          url: href,
        });
      }
    }
  }
  
  return items;
}

export default function HttpBrowserScreen() {
  const insets = useSafeAreaInsets();

  const [connections, setConnections] = useState<HttpConnection[]>([]);
  const [isLoadingConnections, setIsLoadingConnections] = useState<boolean>(true);
  const [showForm, setShowForm] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // フォーム状態
  const [formName, setFormName] = useState<string>("");
  const [formAddress, setFormAddress] = useState<string>("");
  const [formPort, setFormPort] = useState<string>("8081");
  const [formProtocol, setFormProtocol] = useState<"http" | "https">("http");
  const [formBasePath, setFormBasePath] = useState<string>("");
  const [formUsername, setFormUsername] = useState<string>("");
  const [formPassword, setFormPassword] = useState<string>("");
  const [formUseAuth, setFormUseAuth] = useState<boolean>(true);
  const [showPassword, setShowPassword] = useState<boolean>(false);

  // ブラウザー状態
  const [activeConnection, setActiveConnection] = useState<HttpConnection | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [currentPath, setCurrentPath] = useState<string>("");
  const [pathStack, setPathStack] = useState<{ path: string; name: string }[]>([]);
  const [items, setItems] = useState<HttpItem[]>([]);
  const [isLoadingDir, setIsLoadingDir] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");

  const fadeAnim = useRef(new Animated.Value(0)).current;

  // 接続設定の読み込み
  useEffect(() => {
    const loadConnections = async () => {
      try {
        const stored = await SecureStore.getItemAsync(HTTP_CONNECTIONS_STORE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as HttpConnection[];
          console.log("[HTTPBrowser] Loaded", parsed.length, "saved HTTP connections");
          setConnections(parsed);
        }
      } catch (e) {
        console.error("[HTTPBrowser] Failed to load HTTP connections:", e);
      } finally {
        setIsLoadingConnections(false);
      }
    };
    void loadConnections();
  }, []);

  const saveConnections = useCallback(async (conns: HttpConnection[]) => {
    try {
      await SecureStore.setItemAsync(HTTP_CONNECTIONS_STORE_KEY, JSON.stringify(conns));
      console.log("[HTTPBrowser] Saved", conns.length, "HTTP connections");
    } catch (e) {
      console.error("[HTTPBrowser] Failed to save HTTP connections:", e);
    }
  }, []);

  // HTTPディレクトリ一覧取得
  const fetchDirectory = useCallback(
    async (path: string) => {
      if (!activeConnection) return;
      console.log("[HTTPBrowser] Fetching directory:", path || "(root)");
      setIsLoadingDir(true);
      
      try {
        const fullUrl = buildHttpUrl(activeConnection, path);
        console.log("[HTTPBrowser] Request URL:", fullUrl);

        const headers: Record<string, string> = {
          'Accept': 'text/html,application/json',
        };

        if (activeConnection.useAuth) {
          headers['Authorization'] = createAuthHeader(activeConnection.username, activeConnection.password);
        }

        const response = await fetch(fullUrl, {
          method: 'GET',
          headers,
        });

        if (!response.ok) {
          if (response.status === 401) {
            throw new Error("認証に失敗しました。ユーザー名/パスワードを確認してください。");
          } else if (response.status === 404) {
            throw new Error("パスが見つかりません。");
          } else {
            throw new Error(`HTTPエラー: ${response.status} ${response.statusText}`);
          }
        }

        const contentType = response.headers.get('content-type') || '';
        
        let parsedItems: HttpItem[];
        if (contentType.includes('application/json')) {
          // JSON形式のディレクトリ一覧
          const data = await response.json();
          parsedItems = data.items || data.files || [];
        } else {
          // HTML形式のディレクトリ一覧を解析
          parsedItems = await parseDirectoryListing(response);
        }

        console.log("[HTTPBrowser] Got", parsedItems.length, "items");
        setItems(parsedItems);

      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("[HTTPBrowser] Error fetching directory:", errMsg);
        Alert.alert("エラー", `ディレクトリ取得エラー: ${errMsg}`);
      } finally {
        setIsLoadingDir(false);
      }
    },
    [activeConnection]
  );

  // HTTP接続テスト
  const connectToServer = useCallback(
    async (conn: HttpConnection): Promise<void> => {
      console.log("[HTTPBrowser] Connecting to HTTP server:", conn.address);
      setIsConnecting(true);
      setActiveConnection(conn);
      setCurrentPath("");
      setPathStack([{ path: "", name: conn.name }]);
      setItems([]);
      setSearchQuery("");

      try {
        await fetchDirectory("");
        
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }).start();

      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("[HTTPBrowser] Connection failed:", errMsg);
        setActiveConnection(null);
        Alert.alert("接続エラー", errMsg);
      } finally {
        setIsConnecting(false);
      }
    },
    [fetchDirectory, fadeAnim]
  );

  if (isLoadingConnections) {
    return (
      <View style={styles.container}>
        <Stack.Screen
          options={{
            title: "HTTP共有",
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

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: "HTTP共有",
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
            <Globe size={48} color="#4ECDC4" strokeWidth={1.5} />
          </View>
          <Text style={styles.emptyConnectionsTitle}>HTTP共有サーバーに接続</Text>
          <Text style={styles.emptyConnectionsDesc}>
            認証付きHTTPサーバーで{"\n"}安全にファイルにアクセスします
          </Text>

          <TouchableOpacity
            style={styles.addFirstButton}
            onPress={() => setShowForm(true)}
            activeOpacity={0.8}
          >
            <Plus size={20} color={Colors.white} strokeWidth={2} />
            <Text style={styles.addFirstButtonText}>HTTP接続を追加</Text>
          </TouchableOpacity>

          <Text style={styles.networkNote}>
            ※ 認証付きHTTPサーバーを{"\n"}サーバーPC側で起動してください
          </Text>
        </View>
      ) : (
        <View style={styles.container}>
          {!activeConnection ? (
            <View style={styles.connectionsListContainer}>
              <View style={styles.connectionsHeader}>
                <Text style={styles.connectionsTitle}>HTTP接続</Text>
                <TouchableOpacity
                  onPress={() => setShowForm(true)}
                  style={styles.addConnectionButton}
                  activeOpacity={0.7}
                >
                  <Plus size={16} color={Colors.white} strokeWidth={2} />
                  <Text style={styles.addConnectionButtonText}>追加</Text>
                </TouchableOpacity>
              </View>

              <FlatList
                data={connections}
                keyExtractor={(item) => item.id}
                renderItem={({ item }) => (
                  <View style={styles.connectionCard}>
                    <View style={styles.connectionInfo}>
                      <View style={styles.connectionHeader}>
                        <Text style={styles.connectionName}>{item.name}</Text>
                        <View style={styles.connectionActions}>
                          <TouchableOpacity
                            onPress={() => {
                              setEditingId(item.id);
                              setFormName(item.name);
                              setFormAddress(item.address);
                              setFormPort(item.port.toString());
                              setFormProtocol(item.protocol);
                              setFormBasePath(item.basePath);
                              setFormUsername(item.username);
                              setFormPassword(item.password);
                              setFormUseAuth(item.useAuth);
                              setShowForm(true);
                            }}
                            style={styles.actionButton}
                          >
                            <Edit3 size={14} color={Colors.textSecondary} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => {
                              Alert.alert(
                                "削除確認",
                                `接続設定「${item.name}」を削除しますか？`,
                                [
                                  { text: "キャンセル", style: "cancel" },
                                  {
                                    text: "削除",
                                    style: "destructive",
                                    onPress: () => {
                                      const updated = connections.filter((c) => c.id !== item.id);
                                      setConnections(updated);
                                      void saveConnections(updated);
                                    },
                                  },
                                ]
                              );
                            }}
                            style={styles.actionButton}
                          >
                            <Trash2 size={14} color="#FF6B6B" />
                          </TouchableOpacity>
                        </View>
                      </View>
                      <Text style={styles.connectionUrl}>
                        {item.protocol}://{item.address}:{item.port}{item.basePath}
                      </Text>
                      {item.useAuth && (
                        <Text style={styles.connectionAuth}>認証: {item.username}</Text>
                      )}
                    </View>
                    <TouchableOpacity
                      onPress={() => connectToServer(item)}
                      style={styles.connectButton}
                      disabled={isConnecting}
                    >
                      <Text style={styles.connectButtonText}>
                        {isConnecting ? "接続中..." : "接続"}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
                contentContainerStyle={styles.connectionsList}
                ListEmptyComponent={
                  <View style={styles.emptyConnections}>
                    <Text style={styles.emptyConnectionsText}>接続設定がありません</Text>
                  </View>
                }
              />
            </View>
          ) : (
            <Animated.View style={[styles.browserContainer, { opacity: fadeAnim }]}>
              <View style={styles.browserHeader}>
                <TouchableOpacity
                  onPress={() => {
                    setActiveConnection(null);
                    setItems([]);
                    setCurrentPath("");
                    setPathStack([]);
                  }}
                  style={styles.backButton}
                >
                  <ChevronLeft size={20} color={Colors.text} />
                  <Text style={styles.backButtonText}>戻る</Text>
                </TouchableOpacity>
                
                <Text style={styles.serverName}>{activeConnection.name}</Text>
                
                <TouchableOpacity
                  onPress={() => fetchDirectory(currentPath)}
                  style={styles.refreshButton}
                  disabled={isLoadingDir}
                >
                  <RefreshCw 
                    size={18} 
                    color={isLoadingDir ? Colors.textDim : Colors.textSecondary} 
                  />
                </TouchableOpacity>
              </View>

              {/* パンくずリスト */}
              <View style={styles.breadcrumbContainer}>
                <FlatList
                  data={pathStack}
                  horizontal
                  keyExtractor={(item, index) => `${item.path}-${index}`}
                  renderItem={({ item, index }) => (
                    <TouchableOpacity
                      onPress={() => {
                        if (index < pathStack.length - 1) {
                          const newStack = pathStack.slice(0, index + 1);
                          const newPath = newStack[newStack.length - 1].path;
                          setPathStack(newStack);
                          setCurrentPath(newPath);
                          void fetchDirectory(newPath);
                        }
                      }}
                      style={styles.breadcrumbItem}
                    >
                      {index > 0 && (
                        <ChevronRight size={12} color={Colors.textDim} strokeWidth={2} />
                      )}
                      <Text 
                        style={[
                          styles.breadcrumbText,
                          index === pathStack.length - 1 && styles.breadcrumbActive
                        ]}
                      >
                        {item.name}
                      </Text>
                    </TouchableOpacity>
                  )}
                  contentContainerStyle={styles.breadcrumbList}
                  showsHorizontalScrollIndicator={false}
                />
              </View>

              {/* 検索バー */}
              <View style={styles.searchContainer}>
                <Search size={16} color={Colors.textDim} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="ファイル検索..."
                  placeholderTextColor={Colors.textDim}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {searchQuery.length > 0 && (
                  <TouchableOpacity onPress={() => setSearchQuery("")}>
                    <X size={16} color={Colors.textDim} />
                  </TouchableOpacity>
                )}
              </View>

              {/* ファイル一覧 */}
              {isLoadingDir ? (
                <View style={styles.loadingContainer}>
                  <ActivityIndicator size="large" color="#4ECDC4" />
                  <Text style={styles.loadingText}>読み込み中...</Text>
                </View>
              ) : (
                <FlatList
                  data={items.filter((item) =>
                    searchQuery.trim() === "" ||
                    item.name.toLowerCase().includes(searchQuery.toLowerCase())
                  )}
                  keyExtractor={(item, index) => `${item.name}-${index}`}
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      onPress={() => {
                        if (item.type === "folder") {
                          // Prefer server-provided href (already URL-safe), otherwise encode the folder name.
                          const segRaw = item.url?.replace(/^\/+/, "") || encodeURIComponent(item.name);
                          const segment = segRaw.endsWith("/") ? segRaw.slice(0, -1) : segRaw;
                          const newPath = `${currentPath}/${segment}`.replace(/\/{2,}/g, "/");
                          setCurrentPath(newPath);
                          setPathStack((prev) => [...prev, { path: newPath, name: item.name }]);
                          void fetchDirectory(newPath);
                        } else {
                          // ファイルダウンロード処理
                          const isPdf =
                            /\.pdf($|\?)/i.test(item.name.trim()) ||
                            (typeof item.url === "string" && /\.pdf($|\?)/i.test(item.url));

                          if (isPdf) {
                            const filenameOrHref =
                              typeof item.url === "string" && item.url.trim().length > 0
                                ? item.url.replace(/^\/+/, "")
                                : encodeURIComponent(item.name);
                            const pathPart = `${currentPath}/${filenameOrHref}`.replace(/\/{2,}/g, "/");
                            const fullUrl = buildHttpUrl(activeConnection, pathPart);
                            router.push({
                              pathname: "/viewer",
                              params: {
                                uri: fullUrl,
                                name: item.name,
                                needsAuth: activeConnection.useAuth ? "true" : "false",
                                authHeader: activeConnection.useAuth 
                                  ? createAuthHeader(activeConnection.username, activeConnection.password) 
                                  : "",
                              },
                            });
                          } else {
                            Alert.alert("非対応", "PDFファイルのみ対応しています。");
                          }
                        }
                      }}
                      style={[
                        styles.fileItem,
                        !(/\.pdf($|\?)/i.test(item.name.trim()) || (typeof item.url === "string" && /\.pdf($|\?)/i.test(item.url))) && 
                        item.type === "file" && 
                        styles.fileItemDisabled
                      ]}
                    >
                      <View style={[
                        styles.fileIcon,
                        { backgroundColor: item.type === "folder" ? "#4ECDC4" + "18" : "#FF9F43" + "18" }
                      ]}>
                        {item.type === "folder" ? (
                          <Folder size={20} color="#4ECDC4" />
                        ) : (
                          <FileText size={20} color="#FF9F43" />
                        )}
                      </View>
                      
                      <View style={styles.fileDetails}>
                        <Text style={[
                          styles.fileName,
                          !(/\.pdf($|\?)/i.test(item.name.trim()) || (typeof item.url === "string" && /\.pdf($|\?)/i.test(item.url))) && 
                          item.type === "file" && 
                          styles.fileNameDisabled
                        ]}>
                          {item.name}
                        </Text>
                        {item.size && (
                          <Text style={styles.fileSize}>
                            {(item.size / 1024 / 1024).toFixed(2)} MB
                          </Text>
                        )}
                        {item.lastModified && (
                          <Text style={styles.fileDate}>{item.lastModified}</Text>
                        )}
                      </View>
                      
                      <ChevronRight size={16} color={Colors.textDim} />
                    </TouchableOpacity>
                  )}
                  contentContainerStyle={styles.fileList}
                  ListEmptyComponent={
                    <View style={styles.emptyFiles}>
                      <Folder size={40} color={Colors.textDim} />
                      <Text style={styles.emptyFilesText}>ファイルがありません</Text>
                    </View>
                  }
                />
              )}
            </Animated.View>
          )}
        </View>
      )}

      <Modal
        visible={showForm}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowForm(false);
          setEditingId(null);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.modalOverlay}
        >
          <View style={styles.modalContainer}>
            <View style={styles.formContainer}>
              <View style={styles.formHeader}>
                <Text style={styles.formTitle}>
                  {editingId ? "接続を編集" : "新しい接続"}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setShowForm(false);
                    setEditingId(null);
                    setFormName("");
                    setFormAddress("");
                    setFormPort("8081");
                    setFormProtocol("http");
                    setFormBasePath("");
                    setFormUsername("");
                    setFormPassword("");
                    setFormUseAuth(true);
                  }}
                  style={styles.closeButton}
                >
                  <X size={20} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <ScrollView style={styles.formContent} showsVerticalScrollIndicator={false}>
                <View style={styles.quickSetupSection}>
                  <Text style={styles.sectionTitle}>Fire HD10クイック設定</Text>
                  <TouchableOpacity
                    style={styles.quickSetupButton}
                    onPress={() => {
                      setFormName("Fire HD10 Server");
                      setFormAddress("192.168.0.19");
                      setFormPort("8081");
                      setFormProtocol("http");
                      setFormBasePath("");
                      setFormUsername("admin");
                      setFormPassword("secure123");
                      setFormUseAuth(true);
                    }}
                  >
                    <Shield size={16} color="#4ECDC4" strokeWidth={2} />
                    <Text style={styles.quickSetupText}>Fire HD10用設定を自動入力</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.formSection}>
                  <Text style={styles.sectionTitle}>基本設定</Text>

                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>接続名</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formName}
                      onChangeText={setFormName}
                      placeholder="社内サーバー"
                      placeholderTextColor={Colors.textDim}
                    />
                  </View>

                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>サーバーアドレス</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formAddress}
                      onChangeText={setFormAddress}
                      placeholder="192.168.0.199"
                      placeholderTextColor={Colors.textDim}
                      autoCapitalize="none"
                      keyboardType="url"
                    />
                  </View>

                  <View style={styles.inputRow}>
                    <View style={styles.protocolGroup}>
                      <Text style={styles.inputLabel}>プロトコル</Text>
                      <View style={styles.protocolButtons}>
                        <TouchableOpacity
                          onPress={() => setFormProtocol("http")}
                          style={[
                            styles.protocolButton,
                            formProtocol === "http" && styles.protocolButtonActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.protocolButtonText,
                              formProtocol === "http" && styles.protocolButtonTextActive,
                            ]}
                          >
                            HTTP
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => setFormProtocol("https")}
                          style={[
                            styles.protocolButton,
                            formProtocol === "https" && styles.protocolButtonActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.protocolButtonText,
                              formProtocol === "https" && styles.protocolButtonTextActive,
                            ]}
                          >
                            HTTPS
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={styles.portGroup}>
                      <Text style={styles.inputLabel}>ポート</Text>
                      <TextInput
                        style={styles.textInput}
                        value={formPort}
                        onChangeText={setFormPort}
                        placeholder="8081"
                        placeholderTextColor={Colors.textDim}
                        keyboardType="numeric"
                      />
                    </View>
                  </View>

                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>ベースパス（オプション）</Text>
                    <TextInput
                      style={styles.textInput}
                      value={formBasePath}
                      onChangeText={setFormBasePath}
                      placeholder="/files"
                      placeholderTextColor={Colors.textDim}
                      autoCapitalize="none"
                    />
                  </View>
                </View>

                <View style={styles.formSection}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>認証設定</Text>
                    <TouchableOpacity
                      onPress={() => setFormUseAuth(!formUseAuth)}
                      style={[styles.toggle, formUseAuth && styles.toggleActive]}
                    >
                      <View style={[styles.toggleThumb, formUseAuth && styles.toggleThumbActive]} />
                    </TouchableOpacity>
                  </View>

                  {formUseAuth && (
                    <>
                      <View style={styles.inputGroup}>
                        <Text style={styles.inputLabel}>ユーザー名</Text>
                        <TextInput
                          style={styles.textInput}
                          value={formUsername}
                          onChangeText={setFormUsername}
                          placeholder="admin"
                          placeholderTextColor={Colors.textDim}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                      </View>

                      <View style={styles.inputGroup}>
                        <Text style={styles.inputLabel}>パスワード</Text>
                        <View style={styles.passwordContainer}>
                          <TextInput
                            style={styles.passwordInput}
                            value={formPassword}
                            onChangeText={setFormPassword}
                            placeholder="password"
                            placeholderTextColor={Colors.textDim}
                            secureTextEntry={!showPassword}
                            autoCapitalize="none"
                            autoCorrect={false}
                          />
                          <TouchableOpacity
                            onPress={() => setShowPassword(!showPassword)}
                            style={styles.eyeButton}
                          >
                            {showPassword ? (
                              <EyeOff size={16} color={Colors.textSecondary} />
                            ) : (
                              <Eye size={16} color={Colors.textSecondary} />
                            )}
                          </TouchableOpacity>
                        </View>
                      </View>
                    </>
                  )}
                </View>
              </ScrollView>

              <View style={styles.formActions}>
                <TouchableOpacity
                  onPress={() => {
                    setShowForm(false);
                    setEditingId(null);
                  }}
                  style={styles.cancelButton}
                >
                  <Text style={styles.cancelButtonText}>キャンセル</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    if (!formName.trim() || !formAddress.trim()) {
                      Alert.alert("エラー", "接続名とサーバーアドレスは必須です。");
                      return;
                    }

                    const newConnection: HttpConnection = {
                      id: editingId || generateId(),
                      name: formName.trim(),
                      address: formAddress.trim(),
                      port: parseInt(formPort) || 8081,
                      protocol: formProtocol,
                      basePath: formBasePath.trim(),
                      username: formUsername.trim(),
                      password: formPassword,
                      useAuth: formUseAuth,
                    };

                    let updated: HttpConnection[];
                    if (editingId) {
                      updated = connections.map((c) => (c.id === editingId ? newConnection : c));
                    } else {
                      updated = [...connections, newConnection];
                    }

                    setConnections(updated);
                    void saveConnections(updated);
                    setShowForm(false);
                    setEditingId(null);
                  }}
                  style={styles.saveButton}
                >
                  <Text style={styles.saveButtonText}>{editingId ? "更新" : "保存"}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
  // 接続リスト
  connectionsListContainer: {
    flex: 1,
  },
  connectionsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  connectionsTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: Colors.text,
  },
  addConnectionButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#4ECDC4",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    gap: 6,
  },
  addConnectionButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: Colors.white,
  },
  connectionsList: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  connectionCard: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    flexDirection: "row",
    alignItems: "center",
  },
  connectionInfo: {
    flex: 1,
  },
  connectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  connectionName: {
    fontSize: 16,
    fontWeight: "600",
    color: Colors.text,
    flex: 1,
  },
  connectionActions: {
    flexDirection: "row",
    gap: 8,
  },
  actionButton: {
    padding: 4,
  },
  connectionUrl: {
    fontSize: 13,
    color: Colors.textSecondary,
    marginBottom: 2,
  },
  connectionAuth: {
    fontSize: 12,
    color: Colors.textDim,
  },
  connectButton: {
    backgroundColor: "#4ECDC4",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    marginLeft: 12,
  },
  connectButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: Colors.white,
  },
  emptyConnections: {
    alignItems: "center",
    paddingTop: 40,
  },
  emptyConnectionsText: {
    fontSize: 14,
    color: Colors.textDim,
  },
  // ブラウザー
  browserContainer: {
    flex: 1,
  },
  browserHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  backButtonText: {
    fontSize: 14,
    color: Colors.text,
  },
  serverName: {
    fontSize: 16,
    fontWeight: "600",
    color: Colors.text,
    flex: 1,
    textAlign: "center",
  },
  refreshButton: {
    padding: 4,
  },
  breadcrumbContainer: {
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  breadcrumbList: {
    alignItems: "center",
  },
  breadcrumbItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  breadcrumbText: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  breadcrumbActive: {
    color: Colors.text,
    fontWeight: "600",
  },
  searchContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.surface,
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 8,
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
  fileList: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  fileItem: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: Colors.borderLight,
  },
  fileItemDisabled: {
    opacity: 0.5,
  },
  fileIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  fileDetails: {
    flex: 1,
  },
  fileName: {
    fontSize: 15,
    fontWeight: "500",
    color: Colors.text,
  },
  fileNameDisabled: {
    color: Colors.textDim,
  },
  fileSize: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  fileDate: {
    fontSize: 11,
    color: Colors.textDim,
    marginTop: 1,
  },
  emptyFiles: {
    alignItems: "center",
    paddingTop: 60,
    gap: 12,
  },
  emptyFilesText: {
    fontSize: 14,
    color: Colors.textDim,
  },
  // モーダル（RN Modal 内は flex で全面を覆う）
  modalOverlay: {
    flex: 1,
    width: "100%",
    backgroundColor: "rgba(0, 0, 0, 0.6)",
    justifyContent: "center",
    alignItems: "center",
  },
  modalContainer: {
    width: "90%",
    maxWidth: 400,
    maxHeight: "80%",
  },
  formContainer: {
    backgroundColor: Colors.background,
    borderRadius: 16,
    overflow: "hidden",
  },
  formHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  formTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: Colors.text,
  },
  closeButton: {
    padding: 4,
  },
  formContent: {
    maxHeight: 400,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  formSection: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: Colors.text,
    marginBottom: 12,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  inputGroup: {
    marginBottom: 16,
  },
  inputRow: {
    flexDirection: "row",
    gap: 12,
  },
  protocolGroup: {
    flex: 1,
  },
  portGroup: {
    width: 80,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: Colors.text,
    marginBottom: 6,
  },
  textInput: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: Colors.text,
  },
  protocolButtons: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: Colors.borderLight,
    borderRadius: 8,
    overflow: "hidden",
  },
  protocolButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    backgroundColor: Colors.surface,
  },
  protocolButtonActive: {
    backgroundColor: "#4ECDC4",
  },
  protocolButtonText: {
    fontSize: 14,
    fontWeight: "500",
    color: Colors.textSecondary,
  },
  protocolButtonTextActive: {
    color: Colors.white,
  },
  toggle: {
    width: 44,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.borderLight,
    justifyContent: "center",
    paddingHorizontal: 2,
  },
  toggleActive: {
    backgroundColor: "#4ECDC4",
  },
  toggleThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: Colors.white,
    alignSelf: "flex-start",
  },
  toggleThumbActive: {
    alignSelf: "flex-end",
  },
  passwordContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    borderRadius: 8,
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: Colors.text,
  },
  eyeButton: {
    padding: 12,
  },
  formActions: {
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  cancelButton: {
    flex: 1,
    paddingVertical: 12,
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.borderLight,
  },
  cancelButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: Colors.textSecondary,
  },
  saveButton: {
    flex: 1,
    paddingVertical: 12,
    alignItems: "center",
    borderRadius: 8,
    backgroundColor: "#4ECDC4",
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: Colors.white,
  },
  quickSetupSection: {
    marginBottom: 20,
    padding: 16,
    backgroundColor: "#4ECDC418",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#4ECDC440",
  },
  quickSetupButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: "#4ECDC4",
    borderRadius: 8,
    gap: 8,
  },
  quickSetupText: {
    fontSize: 14,
    fontWeight: "600",
    color: Colors.white,
  },
});