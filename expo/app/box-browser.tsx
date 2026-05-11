import React, { useState, useCallback, useMemo, useRef, useEffect } from "react";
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
} from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import {
  Folder,
  FileText,
  ChevronLeft,
  ChevronRight,
  Cloud,
  LogOut,
  Lock,
  RefreshCw,
  Copy,
  Info,
  Search,
  X,
  Server,
  Globe,
  Shield,
} from "lucide-react-native";
import { Colors } from "@/constants/colors";
import { formatFileSize, formatDate } from "@/mocks/box-files";

let AuthSession: typeof import("expo-auth-session") | null = null;
let WebBrowser: typeof import("expo-web-browser") | null = null;
let ExpoFile: typeof import("expo-file-system").File | null = null;
let Directory: typeof import("expo-file-system").Directory | null = null;
let Paths: typeof import("expo-file-system").Paths | null = null;

if (Platform.OS !== 'web') {
  try {
    AuthSession = require("expo-auth-session");
    WebBrowser = require("expo-web-browser");
    WebBrowser?.maybeCompleteAuthSession();
    const fs = require("expo-file-system");
    ExpoFile = fs.File;
    Directory = fs.Directory;
    Paths = fs.Paths;
  } catch (e) {
    console.warn("[BoxBrowser] Failed to load native modules:", e);
  }
}

const BOX_CLIENT_ID = process.env.EXPO_PUBLIC_BOX_CLIENT_ID ?? "";
const BOX_API_BASE = "https://api.box.com/2.0";
const SECURE_STORE_ACCESS_TOKEN_KEY = "box_access_token";
const SECURE_STORE_REFRESH_TOKEN_KEY = "box_refresh_token";

interface DiscoveryDoc {
  authorizationEndpoint: string;
  tokenEndpoint: string;
}

const boxDiscovery: DiscoveryDoc = {
  authorizationEndpoint: "https://account.box.com/api/oauth2/authorize",
  tokenEndpoint: "https://api.box.com/oauth2/token",
};

interface BoxItem {
  id: string;
  name: string;
  type: "file" | "folder";
  size: number;
  modified_at: string;
  path_collection?: {
    entries: { id: string; name: string }[];
  };
}

export default function BoxBrowserScreen() {
  const insets = useSafeAreaInsets();
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshTokenStr, setRefreshTokenStr] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState<boolean>(false);
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(true);
  const codeExchangedRef = useRef<string | null>(null);
  const [currentFolderId, setCurrentFolderId] = useState<string>("0");
  const [folderStack, setFolderStack] = useState<{ id: string; name: string }[]>([
    { id: "0", name: "すべてのファイル" },
  ]);
  const [folderItems, setFolderItems] = useState<BoxItem[]>([]);
  const [isLoadingFolder, setIsLoadingFolder] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<string | null>(null);
  const [showRedirectInfo, setShowRedirectInfo] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [searchResults, setSearchResults] = useState<BoxItem[] | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const saveTokens = useCallback(async (access: string, refresh: string) => {
    try {
      await SecureStore.setItemAsync(SECURE_STORE_ACCESS_TOKEN_KEY, access);
      await SecureStore.setItemAsync(SECURE_STORE_REFRESH_TOKEN_KEY, refresh);
      console.log("[BoxBrowser] Tokens saved to SecureStore");
    } catch (e) {
      console.error("[BoxBrowser] Failed to save tokens:", e);
    }
  }, []);

  const clearTokens = useCallback(async () => {
    try {
      await SecureStore.deleteItemAsync(SECURE_STORE_ACCESS_TOKEN_KEY);
      await SecureStore.deleteItemAsync(SECURE_STORE_REFRESH_TOKEN_KEY);
      console.log("[BoxBrowser] Tokens cleared from SecureStore");
    } catch (e) {
      console.error("[BoxBrowser] Failed to clear tokens:", e);
    }
  }, []);

  const refreshBoxToken = useCallback(async (refToken: string) => {
    console.log("[BoxBrowser] Refreshing token...");
    if (!BOX_CLIENT_ID) {
      throw new Error("BOX_CLIENT_ID is not set.");
    }

    const response = await fetch("https://api.box.com/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refToken,
        client_id: BOX_CLIENT_ID,
      }).toString(),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error_description || "Refresh failed");
    }

    const data = await response.json();
    return {
      accessToken: data.access_token as string,
      refreshToken: data.refresh_token as string,
    };
  }, []);

  const fetchFolderContents = useCallback(
    async (folderId: string, token: string, refreshTok?: string, silent?: boolean) => {
      console.log("[BoxBrowser] Fetching folder:", folderId);
      setIsLoadingFolder(true);
      try {
        const response = await fetch(`${BOX_API_BASE}/folders/${folderId}/items?fields=id,name,type,size,modified_at`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (!response.ok) {
          if (response.status === 401) throw new Error("401");
          throw new Error(`Failed to fetch: ${response.status}`);
        }

        const data = await response.json();
        setFolderItems((data.entries ?? []) as BoxItem[]);
      } catch (error: any) {
        const errMsg = error.message;
        console.error("[BoxBrowser] Error fetching folder:", errMsg);
        const currentRefresh = refreshTok ?? refreshTokenStr;
        if (errMsg.includes("401") && currentRefresh) {
          try {
            const newTokens = await refreshBoxToken(currentRefresh);
            setAccessToken(newTokens.accessToken);
            setRefreshTokenStr(newTokens.refreshToken);
            await saveTokens(newTokens.accessToken, newTokens.refreshToken);
            
            const retryRes = await fetch(`${BOX_API_BASE}/folders/${folderId}/items?fields=id,name,type,size,modified_at`, {
              headers: { Authorization: `Bearer ${newTokens.accessToken}` },
            });
            const retryData = await retryRes.json();
            setFolderItems((retryData.entries ?? []) as BoxItem[]);
            return;
          } catch (refreshErr) {
            console.error("[BoxBrowser] Token refresh failed:", refreshErr);
            setAccessToken(null);
            setRefreshTokenStr(null);
            void clearTokens();
            setFolderItems([]);
            setCurrentFolderId("0");
            setFolderStack([{ id: "0", name: "すべてのファイル" }]);
            fadeAnim.setValue(0);
            if (!silent) Alert.alert("セッション期限切れ", "再度ログインしてください。");
            return;
          }
        }
        if (errMsg.includes("401")) {
          setAccessToken(null);
          setRefreshTokenStr(null);
          void clearTokens();
          setFolderItems([]);
          setCurrentFolderId("0");
          setFolderStack([{ id: "0", name: "すべてのファイル" }]);
          fadeAnim.setValue(0);
          if (!silent) Alert.alert("セッション期限切れ", "再度ログインしてください。");
          return;
        }
        Alert.alert("エラー", "フォルダの読み込みに失敗しました。");
      } finally {
        setIsLoadingFolder(false);
      }
    },
    [refreshTokenStr, refreshBoxToken, saveTokens, clearTokens, fadeAnim]
  );

  const redirectUri = useMemo(() => {
    if (Platform.OS === 'web') return `${window.location.origin}/box-browser`;
    if (AuthSession) return AuthSession.makeRedirectUri({ scheme: 'rork-app', path: 'box-browser' });
    return "";
  }, []);

  const [nativeRequest, setNativeRequest] = useState<{ url?: string } | null>(null);
  const [nativeResponse, setNativeResponse] = useState<any>(null);
  const promptAsyncRef = useRef<(() => Promise<void>) | null>(null);

  const handleCodeExchange = useCallback(
    async (code: string) => {
      if (codeExchangedRef.current === code) return;
      codeExchangedRef.current = code;

      try {
        if (!BOX_CLIENT_ID) throw new Error("BOX_CLIENT_ID is not set.");
        const response = await fetch("https://api.box.com/oauth2/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: BOX_CLIENT_ID,
            redirect_uri: redirectUri,
          }).toString(),
        });

        if (!response.ok) {
          const errData = await response.json();
          throw new Error(errData.error_description || "Token exchange failed");
        }

        const tokenData = await response.json();
        setAccessToken(tokenData.access_token);
        setRefreshTokenStr(tokenData.refresh_token);
        setIsAuthenticating(false);
        void saveTokens(tokenData.access_token, tokenData.refresh_token);

        Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
        void fetchFolderContents("0", tokenData.access_token);
      } catch (error: any) {
        console.error("[BoxBrowser] Token exchange error:", error);
        setIsAuthenticating(false);
        codeExchangedRef.current = null;
        Alert.alert("認証エラー", error.message || "再試行してください。");
      }
    },
    [fadeAnim, fetchFolderContents, saveTokens, redirectUri]
  );

  useEffect(() => {
    if (Platform.OS === 'web' || !AuthSession) return;
    const req = new AuthSession.AuthRequest({
      clientId: BOX_CLIENT_ID,
      redirectUri,
      scopes: [],
      responseType: AuthSession.ResponseType.Code,
    });
    let cancelled = false;
    req.makeAuthUrlAsync(boxDiscovery).then((url) => {
      if (cancelled) return;
      setNativeRequest({ url });
      promptAsyncRef.current = async () => {
        try {
          const result = await req.promptAsync(boxDiscovery);
          if (!cancelled) setNativeResponse(result);
        } catch (e) { console.error("[BoxBrowser] promptAsync error:", e); }
      };
    });
    return () => { cancelled = true; };
  }, [redirectUri]);

  useEffect(() => {
    if (!nativeResponse) return;
    if (nativeResponse.type === "success" && nativeResponse.params?.code) {
      void handleCodeExchange(nativeResponse.params.code);
    } else if (nativeResponse.type === "error" || nativeResponse.type === "dismiss") {
      setIsAuthenticating(false);
      if (nativeResponse.type === "error") Alert.alert("認証エラー", nativeResponse.error?.message || "エラーが発生しました");
    }
  }, [nativeResponse, handleCodeExchange]);

  useEffect(() => {
    const restoreSession = async () => {
      try {
        const storedAccess = await SecureStore.getItemAsync(SECURE_STORE_ACCESS_TOKEN_KEY);
        const storedRefresh = await SecureStore.getItemAsync(SECURE_STORE_REFRESH_TOKEN_KEY);
        if (storedAccess && storedRefresh) {
          setAccessToken(storedAccess);
          setRefreshTokenStr(storedRefresh);
          Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
          void fetchFolderContents("0", storedAccess, storedRefresh, true);
        }
      } catch (e) { console.error("[BoxBrowser] Failed to restore session:", e);
      } finally { setIsRestoringSession(false); }
    };
    void restoreSession();
  }, []);

  const handleAuth = useCallback(async () => {
    setIsAuthenticating(true);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const state = Math.random().toString(36).substring(2, 15);
      const authUrl = `https://account.box.com/api/oauth2/authorize?response_type=code&client_id=${encodeURIComponent(BOX_CLIENT_ID)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
      const width = 600, height = 700;
      const left = window.screenX + (window.outerWidth - width) / 2;
      const top = window.screenY + (window.outerHeight - height) / 2;
      const popup = window.open(authUrl, 'box_auth', `width=${width},height=${height},left=${left},top=${top}`);
      if (!popup) { Alert.alert("ポップアップブロック", "許可してください。"); setIsAuthenticating(false); return; }
      const poll = setInterval(() => {
        if (popup.closed) { clearInterval(poll); setTimeout(() => setIsAuthenticating(false), 1500); }
      }, 500);
    } else if (promptAsyncRef.current) {
      await promptAsyncRef.current();
    } else {
      Alert.alert("エラー", "準備ができていません。");
      setIsAuthenticating(false);
    }
  }, [redirectUri, handleCodeExchange]);

  const handleLogout = useCallback(() => {
    Alert.alert("ログアウト", "Box.comからログアウトしますか？", [
      { text: "キャンセル", style: "cancel" },
      { text: "ログアウト", style: "destructive", onPress: () => {
          setAccessToken(null); setRefreshTokenStr(null); void clearTokens();
          setCurrentFolderId("0"); setFolderStack([{ id: "0", name: "すべてのファイル" }]);
          setFolderItems([]); fadeAnim.setValue(0);
        }},
    ]);
  }, [fadeAnim, clearTokens]);

  const openFolder = useCallback((folder: BoxItem) => {
    if (!accessToken) return;
    setCurrentFolderId(folder.id);
    setFolderStack((prev) => [...prev, { id: folder.id, name: folder.name }]);
    void fetchFolderContents(folder.id, accessToken);
  }, [accessToken, fetchFolderContents]);

  const goBack = useCallback(() => {
    if (folderStack.length <= 1 || !accessToken) return;
    const newStack = folderStack.slice(0, -1);
    setFolderStack(newStack);
    const parentId = newStack[newStack.length - 1].id;
    setCurrentFolderId(parentId);
    void fetchFolderContents(parentId, accessToken);
  }, [folderStack, accessToken, fetchFolderContents]);

  const handleFileSelect = useCallback(async (file: BoxItem) => {
    if (!accessToken) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) { Alert.alert("非対応", "PDFのみ対応。"); return; }
    setIsDownloading(file.id);
    try {
      if (Platform.OS === "web") {
        const res = await fetch(`${BOX_API_BASE}/files/${file.id}/content`, { headers: { Authorization: `Bearer ${accessToken}` } });
        if (!res.ok) throw new Error("Download failed");
        const blob = await res.blob();
        router.push({ pathname: "/viewer", params: { uri: URL.createObjectURL(blob), name: file.name } });
      } else {
        if (!ExpoFile || !Directory || !Paths) throw new Error("File system not available");
        const cacheDir = new Directory(Paths.cache, "box_downloads");
        if (!cacheDir.exists) cacheDir.create({ intermediates: true });
        const destFile = new ExpoFile(cacheDir, `box_${file.id}.pdf`);
        if (destFile.exists) destFile.delete();
        const downloaded = await ExpoFile.downloadFileAsync(`${BOX_API_BASE}/files/${file.id}/content`, destFile, { headers: { Authorization: `Bearer ${accessToken}` } });
        router.push({ pathname: "/viewer", params: { uri: downloaded.uri, name: file.name } });
      }
    } catch (error) { console.error(error); Alert.alert("エラー", "失敗。");
    } finally { setIsDownloading(null); }
  }, [accessToken]);

  const handleRefresh = useCallback(() => { if (accessToken) void fetchFolderContents(currentFolderId, accessToken); }, [accessToken, currentFolderId, fetchFolderContents]);

  const copyRedirectUri = useCallback(() => {
    if (Platform.OS === "web") navigator.clipboard?.writeText(redirectUri);
    Alert.alert("コピー", "完了");
  }, [redirectUri]);

  const searchBoxFiles = useCallback(async (query: string, token: string) => {
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 2) { setSearchResults(trimmed ? [] : null); setIsSearching(false); return; }
    setIsSearching(true);
    try {
      let url = `${BOX_API_BASE}/search?query=${encodeURIComponent(trimmed)}&limit=30&fields=id,name,type,size,modified_at,path_collection`;
      if (currentFolderId !== "0") url += `&ancestor_folder_ids=${currentFolderId}`;
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) {
        if (response.status === 401 && refreshTokenStr) {
          const newTokens = await refreshBoxToken(refreshTokenStr);
          setAccessToken(newTokens.accessToken);
          setRefreshTokenStr(newTokens.refreshToken);
          await saveTokens(newTokens.accessToken, newTokens.refreshToken);
          const retryRes = await fetch(url, { headers: { Authorization: `Bearer ${newTokens.accessToken}` } });
          const retryData = await retryRes.json();
          setSearchResults((retryData.entries ?? []) as BoxItem[]);
          return;
        }
        throw new Error(`Search failed: ${response.status}`);
      }
      const data = await response.json();
      setSearchResults((data.entries ?? []) as BoxItem[]);
    } catch (error) { console.error(error); setSearchResults([]);
    } finally { setIsSearching(false); }
  }, [currentFolderId, refreshTokenStr, refreshBoxToken, saveTokens]);

  const accessTokenRef = useRef<string | null>(null);
  accessTokenRef.current = accessToken;

  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    const trimmed = searchQuery.trim();
    if (!trimmed) { setSearchResults(null); setIsSearching(false); return; }
    if (trimmed.length < 2) { setIsSearching(false); setSearchResults([]); return; }
    if (!accessTokenRef.current) return;
    setIsSearching(true);
    const token = accessTokenRef.current;
    searchTimerRef.current = setTimeout(() => void searchBoxFiles(trimmed, token), 600);
    return () => { if (searchTimerRef.current) clearTimeout(searchTimerRef.current); };
  }, [searchQuery, searchBoxFiles]);

  const displayItems = useMemo(() => (searchQuery.trim() && searchResults !== null ? searchResults : folderItems), [folderItems, searchQuery, searchResults]);

  const renderBreadcrumb = useCallback(() => (
    <View style={styles.breadcrumb}>
      {folderStack.map((item, index) => (
        <View key={item.id + index} style={styles.breadcrumbItem}>
          {index > 0 && <ChevronRight size={14} color={Colors.textDim} strokeWidth={2} />}
          <TouchableOpacity onPress={() => {
            if (index < folderStack.length - 1 && accessToken) {
              const newStack = folderStack.slice(0, index + 1);
              setFolderStack(newStack);
              setCurrentFolderId(newStack[newStack.length - 1].id);
              void fetchFolderContents(newStack[newStack.length - 1].id, accessToken);
            }
          }} disabled={index === folderStack.length - 1}>
            <Text style={[styles.breadcrumbText, index === folderStack.length - 1 && styles.breadcrumbActive]} numberOfLines={1}>{item.name}</Text>
          </TouchableOpacity>
        </View>
      ))}
    </View>
  ), [folderStack, accessToken, fetchFolderContents]);

  const renderItem = useCallback(({ item }: { item: BoxItem }) => {
    const isFolder = item.type === "folder";
    const isPdf = item.name.toLowerCase().endsWith(".pdf");
    const downloading = isDownloading === item.id;
    let pathLabel = null;
    if (searchQuery.trim() && item.path_collection?.entries) {
      pathLabel = item.path_collection.entries.slice(1).map(e => e.name).join(" / ");
    }

    return (
      <TouchableOpacity
        style={[styles.fileRow, !isFolder && !isPdf && styles.fileRowDisabled]}
        onPress={() => (isFolder ? openFolder(item) : handleFileSelect(item))}
        disabled={downloading || (!isFolder && !isPdf)}
      >
        <View style={[styles.fileIcon, { backgroundColor: isFolder ? Colors.amber + "18" : isPdf ? Colors.accent + "18" : Colors.textDim + "18" }]}>
          {isFolder ? <Folder size={20} color={Colors.amber} /> : <FileText size={20} color={isPdf ? Colors.accent : Colors.textDim} />}
        </View>
        <View style={styles.fileInfo}>
          <Text style={[styles.fileName, !isFolder && !isPdf && styles.fileNameDisabled]} numberOfLines={1}>{item.name}</Text>
          {pathLabel ? <Text style={styles.filePathLabel} numberOfLines={1}>📁 {pathLabel}</Text> : null}
          <Text style={styles.fileMeta}>{isFolder ? "フォルダ" : formatFileSize(item.size)} · {formatDate(item.modified_at)}</Text>
        </View>
        {downloading ? <ActivityIndicator size="small" color={Colors.accent} /> : isFolder ? <ChevronRight size={18} color={Colors.textDim} /> : null}
      </TouchableOpacity>
    );
  }, [isDownloading, openFolder, handleFileSelect, searchQuery]);

  if (isRestoringSession) return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: "Box.com", headerLeft: () => <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}><ChevronLeft size={24} color={Colors.text} /></TouchableOpacity> }} />
      <View style={styles.loadingContainer}><ActivityIndicator size="large" color="#0061D5" /><Text style={styles.loadingText}>セッション復元中...</Text></View>
    </View>
  );

  if (!accessToken) return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: "Box.com", headerLeft: () => <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}><ChevronLeft size={24} color={Colors.text} /></TouchableOpacity> }} />
      <View style={styles.authContainer}>
        <View style={styles.boxLogoContainer}><Cloud size={48} color="#0061D5" /></View>
        <Text style={styles.authTitle}>Box.comに接続</Text>
        <Text style={styles.authDesc}>PDFファイルにアクセス可能です</Text>
        {isAuthenticating ? <ActivityIndicator size="large" color="#0061D5" /> : (
          <TouchableOpacity style={[styles.authButton, Platform.OS !== 'web' && !nativeRequest && styles.authButtonDisabled]} onPress={handleAuth} disabled={Platform.OS !== 'web' && !nativeRequest}>
            <Lock size={18} color={Colors.white} /><Text style={styles.authButtonText}>Boxにログイン</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.infoToggle} onPress={() => setShowRedirectInfo(!showRedirectInfo)}><Info size={14} color={Colors.textDim} /><Text style={styles.infoToggleText}>{showRedirectInfo ? "設定情報を閉じる" : "設定情報を表示"}</Text></TouchableOpacity>
        {showRedirectInfo && (
          <View style={styles.debugInfo}>
            <Text style={styles.debugLabel}>Client ID:</Text><Text style={styles.debugValue} selectable>{BOX_CLIENT_ID || "未設定"}</Text>
            <Text style={styles.debugLabel}>Redirect URI:</Text>
            <TouchableOpacity style={styles.copyRow} onPress={copyRedirectUri}><Text style={styles.debugValueUri} selectable numberOfLines={3}>{redirectUri}</Text><Copy size={14} color={Colors.accent} /></TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <Stack.Screen options={{
          title: "Box.com",
          headerLeft: () => <TouchableOpacity onPress={folderStack.length > 1 ? goBack : () => router.back()} style={styles.headerBtn}><ChevronLeft size={24} color={Colors.text} /></TouchableOpacity>,
          headerRight: () => <View style={styles.headerRightRow}><TouchableOpacity onPress={handleRefresh} style={styles.headerBtn}><RefreshCw size={18} color={Colors.textSecondary} /></TouchableOpacity><TouchableOpacity onPress={handleLogout} style={styles.headerBtn}><LogOut size={18} color={Colors.textSecondary} /></TouchableOpacity></View>,
        }}
      />
      <Animated.View style={[styles.content, { opacity: fadeAnim }]}>
        {renderBreadcrumb()}
        <View style={styles.searchContainer}><Search size={16} color={Colors.textDim} /><TextInput style={styles.searchInput} placeholder="検索..." placeholderTextColor={Colors.textDim} value={searchQuery} onChangeText={setSearchQuery} autoCapitalize="none" />{searchQuery.length > 0 && <TouchableOpacity onPress={() => setSearchQuery("")}><X size={16} color={Colors.textDim} /></TouchableOpacity>}</View>
        {isLoadingFolder || isSearching ? <View style={styles.loadingContainer}><ActivityIndicator size="large" color={Colors.accent} /><Text style={styles.loadingText}>{isSearching ? "検索中..." : "読み込み中..."}</Text></View> : (
          <FlatList data={displayItems} renderItem={renderItem} keyExtractor={(item) => item.id} contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 16 }]} ListEmptyComponent={<View style={styles.emptyState}><Folder size={40} color={Colors.textDim} /><Text style={styles.emptyText}>ファイルがありません</Text></View>} ItemSeparatorComponent={() => <View style={styles.separator} />} />
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  headerBtn: { padding: 4, marginHorizontal: 4 },
  headerRightRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  authContainer: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32 },
  boxLogoContainer: { width: 80, height: 80, borderRadius: 20, backgroundColor: "#0061D518", alignItems: "center", justifyContent: "center", marginBottom: 20 },
  authTitle: { fontSize: 22, fontWeight: "700", color: Colors.text, marginBottom: 8 },
  authDesc: { fontSize: 14, color: Colors.textSecondary, textAlign: "center", marginBottom: 30 },
  authButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "#0061D5", borderRadius: 12, paddingVertical: 14, paddingHorizontal: 28, gap: 8 },
  authButtonDisabled: { opacity: 0.5 },
  authButtonText: { fontSize: 16, fontWeight: "600", color: Colors.white },
  infoToggle: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 20 },
  infoToggleText: { fontSize: 12, color: Colors.textDim },
  debugInfo: { marginTop: 10, backgroundColor: Colors.surface, borderRadius: 10, padding: 12, width: "100%" },
  debugLabel: { fontSize: 10, fontWeight: "600", color: Colors.textSecondary, marginTop: 6 },
  debugValue: { fontSize: 11, color: Colors.text },
  debugValueUri: { fontSize: 10, color: Colors.accent, flex: 1 },
  copyRow: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: Colors.background, borderRadius: 6, padding: 8, marginTop: 2 },
  content: { flex: 1 },
  breadcrumb: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 8, backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border, flexWrap: "wrap", gap: 4 },
  breadcrumbItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  breadcrumbText: { fontSize: 12, color: Colors.textSecondary },
  breadcrumbActive: { color: Colors.text, fontWeight: "600" },
  searchContainer: { flexDirection: "row", alignItems: "center", backgroundColor: Colors.surface, marginHorizontal: 16, marginTop: 8, borderRadius: 8, borderWidth: 1, borderColor: Colors.borderLight, paddingHorizontal: 10, height: 36, gap: 6 },
  searchInput: { flex: 1, fontSize: 13, color: Colors.text, paddingVertical: 0 },
  loadingContainer: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  loadingText: { fontSize: 13, color: Colors.textSecondary },
  listContent: { paddingHorizontal: 16, paddingTop: 8 },
  fileRow: { flexDirection: "row", alignItems: "center", paddingVertical: 12, paddingHorizontal: 10, backgroundColor: Colors.surface, borderRadius: 10, borderWidth: 1, borderColor: Colors.borderLight },
  fileRowDisabled: { opacity: 0.4 },
  fileIcon: { width: 36, height: 36, borderRadius: 8, alignItems: "center", justifyContent: "center", marginRight: 10 },
  fileInfo: { flex: 1 },
  fileName: { fontSize: 14, fontWeight: "500", color: Colors.text },
  fileNameDisabled: { color: Colors.textDim },
  fileMeta: { fontSize: 11, color: Colors.textSecondary },
  filePathLabel: { fontSize: 10, color: Colors.textDim },
  separator: { height: 6 },
  emptyState: { alignItems: "center", justifyContent: "center", paddingTop: 60, gap: 10 },
  emptyText: { fontSize: 14, color: Colors.textDim },
});
