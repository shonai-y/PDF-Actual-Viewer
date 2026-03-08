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
} from "lucide-react-native";
import { Colors } from "@/constants/colors";
import { trpc } from "@/lib/trpc";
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
const RORK_API_BASE = process.env.EXPO_PUBLIC_RORK_API_BASE_URL ?? "";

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

interface BoxFolderResponse {
  entries: BoxItem[];
  total_count: number;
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

  const exchangeTokenMutation = trpc.box.exchangeToken.useMutation();
  const refreshTokenMutation = trpc.box.refreshToken.useMutation();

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

  const redirectUri = useMemo(() => {
    if (Platform.OS === 'web') {
      const uri = `${RORK_API_BASE}/api/auth/box/callback`;
      console.log("[BoxBrowser] Web redirect URI (backend callback):", uri);
      return uri;
    }
    if (AuthSession) {
      return AuthSession.makeRedirectUri();
    }
    return "";
  }, []);

  const [nativeRequest, setNativeRequest] = useState<{ url?: string } | null>(null);
  const [nativeResponse, setNativeResponse] = useState<{ type: string; params?: Record<string, string>; error?: { message?: string } } | null>(null);
  const promptAsyncRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web' || !AuthSession) return;
    const discovery = boxDiscovery;
    const config = {
      clientId: BOX_CLIENT_ID,
      redirectUri,
      scopes: [] as string[],
      responseType: "code" as const,
    };
    let cancelled = false;

    const req = new AuthSession.AuthRequest(config);
    req.makeAuthUrlAsync(discovery).then((url) => {
      if (cancelled) return;
      setNativeRequest({ url });
      promptAsyncRef.current = async () => {
        try {
          const result = await req.promptAsync(discovery);
          if (!cancelled) {
            setNativeResponse(result as { type: string; params?: Record<string, string>; error?: { message?: string } });
          }
        } catch (e) {
          console.error("[BoxBrowser] promptAsync error:", e);
        }
      };
    }).catch((e) => {
      console.error("[BoxBrowser] Failed to create auth request:", e);
    });

    return () => { cancelled = true; };
  }, [redirectUri]);

  useEffect(() => {
    console.log("[BoxBrowser] AuthSession redirect URI:", redirectUri);
    console.log("[BoxBrowser] Client ID:", BOX_CLIENT_ID ? `${BOX_CLIENT_ID.substring(0, 8)}...` : "NOT SET");
  }, [redirectUri]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (code) {
      console.log("[BoxBrowser] Got auth code from URL params on web");
      window.history.replaceState({}, '', window.location.pathname);
      void handleCodeExchange(code);
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'box_auth_success' && event.data?.code) {
        console.log("[BoxBrowser] Got auth code via postMessage");
        void handleCodeExchange(event.data.code);
      } else if (event.data?.type === 'box_auth_error') {
        console.error("[BoxBrowser] Auth error via postMessage:", event.data.error);
        setIsAuthenticating(false);
        Alert.alert("認証エラー", `Box認証に失敗しました: ${event.data.error ?? "不明なエラー"}`);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useEffect(() => {
    const restoreSession = async () => {
      try {
        const storedAccess = await SecureStore.getItemAsync(SECURE_STORE_ACCESS_TOKEN_KEY);
        const storedRefresh = await SecureStore.getItemAsync(SECURE_STORE_REFRESH_TOKEN_KEY);
        if (storedAccess && storedRefresh) {
          console.log("[BoxBrowser] Restoring saved session");
          setAccessToken(storedAccess);
          setRefreshTokenStr(storedRefresh);
          Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 300,
            useNativeDriver: true,
          }).start();
          void fetchFolderContents("0", storedAccess);
        } else {
          console.log("[BoxBrowser] No saved session found");
        }
      } catch (e) {
        console.error("[BoxBrowser] Failed to restore session:", e);
      } finally {
        setIsRestoringSession(false);
      }
    };
    void restoreSession();
  }, []);

  const fetchFolderContents = useCallback(
    async (folderId: string, token: string) => {
      console.log("[BoxBrowser] Fetching folder:", folderId);
      setIsLoadingFolder(true);
      try {
        const res = await fetch(
          `${BOX_API_BASE}/folders/${folderId}/items?fields=id,name,type,size,modified_at&limit=100`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );

        if (res.status === 401) {
          console.log("[BoxBrowser] Token expired, attempting refresh");
          if (refreshTokenStr) {
            try {
              const newTokens = await refreshTokenMutation.mutateAsync({
                refreshToken: refreshTokenStr,
              });
              setAccessToken(newTokens.accessToken);
              setRefreshTokenStr(newTokens.refreshToken);
              void saveTokens(newTokens.accessToken, newTokens.refreshToken);
              const retryResponse = await fetch(
                `${BOX_API_BASE}/folders/${folderId}/items?fields=id,name,type,size,modified_at&limit=100`,
                {
                  headers: { Authorization: `Bearer ${newTokens.accessToken}` },
                }
              );
              if (!retryResponse.ok) throw new Error("Retry failed");
              const retryData: BoxFolderResponse = await retryResponse.json();
              setFolderItems(retryData.entries ?? []);
              return;
            } catch {
              console.error("[BoxBrowser] Token refresh failed");
              setAccessToken(null);
              setRefreshTokenStr(null);
              void clearTokens();
              Alert.alert("セッション期限切れ", "再度ログインしてください。");
              return;
            }
          }
          setAccessToken(null);
          void clearTokens();
          Alert.alert("セッション期限切れ", "再度ログインしてください。");
          return;
        }

        if (!res.ok) {
          throw new Error(`API error: ${res.status}`);
        }

        const data: BoxFolderResponse = await res.json();
        console.log("[BoxBrowser] Got", data.entries?.length ?? 0, "items");
        setFolderItems(data.entries ?? []);
      } catch (error) {
        console.error("[BoxBrowser] Error fetching folder:", error);
        Alert.alert("エラー", "フォルダの読み込みに失敗しました。");
      } finally {
        setIsLoadingFolder(false);
      }
    },
    [refreshTokenStr, refreshTokenMutation, saveTokens, clearTokens]
  );

  const handleCodeExchange = useCallback(
    async (code: string) => {
      if (codeExchangedRef.current === code) {
        console.log("[BoxBrowser] Code already exchanged, skipping");
        return;
      }
      codeExchangedRef.current = code;

      try {
        console.log("[BoxBrowser] Exchanging code for token, redirectUri:", redirectUri);
        const tokenData = await exchangeTokenMutation.mutateAsync({
          code,
          redirectUri,
        });

        setAccessToken(tokenData.accessToken);
        setRefreshTokenStr(tokenData.refreshToken);
        setIsAuthenticating(false);
        void saveTokens(tokenData.accessToken, tokenData.refreshToken);

        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 400,
          useNativeDriver: true,
        }).start();

        void fetchFolderContents("0", tokenData.accessToken);
        console.log("[BoxBrowser] Auth complete");
      } catch (error) {
        console.error("[BoxBrowser] Token exchange error:", error);
        setIsAuthenticating(false);
        codeExchangedRef.current = null;
        Alert.alert("認証エラー", "トークンの取得に失敗しました。再試行してください。");
      }
    },
    [exchangeTokenMutation, redirectUri, fadeAnim, fetchFolderContents, saveTokens]
  );

  useEffect(() => {
    if (!nativeResponse) return;

    if (nativeResponse.type === "success" && nativeResponse.params?.code) {
      const code = nativeResponse.params.code;
      console.log("[BoxBrowser] Got auth code from AuthSession");
      void handleCodeExchange(code);
    } else if (nativeResponse.type === "error") {
      console.error("[BoxBrowser] Auth error:", nativeResponse.error);
      setIsAuthenticating(false);
      Alert.alert("認証エラー", `Box認証に失敗しました: ${nativeResponse.error?.message ?? "不明なエラー"}`);
    } else if (nativeResponse.type === "dismiss") {
      console.log("[BoxBrowser] Auth dismissed");
      setIsAuthenticating(false);
    }
  }, [nativeResponse]);

  const handleAuth = useCallback(async () => {
    console.log("[BoxBrowser] Starting OAuth");
    console.log("[BoxBrowser] redirect URI:", redirectUri);
    console.log("[BoxBrowser] client ID:", BOX_CLIENT_ID);
    setIsAuthenticating(true);

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const state = Math.random().toString(36).substring(2, 15);
      const authUrl = `https://account.box.com/api/oauth2/authorize?response_type=code&client_id=${encodeURIComponent(BOX_CLIENT_ID)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
      console.log("[BoxBrowser] Opening auth URL in popup:", authUrl);

      const width = 600;
      const height = 700;
      const left = window.screenX + (window.outerWidth - width) / 2;
      const top = window.screenY + (window.outerHeight - height) / 2;
      const popup = window.open(
        authUrl,
        'box_auth',
        `width=${width},height=${height},left=${left},top=${top},toolbar=no,menubar=no`
      );

      if (!popup) {
        console.error("[BoxBrowser] Popup blocked, falling back to redirect");
        Alert.alert("ポップアップブロック", "ポップアップがブロックされました。ブラウザの設定でポップアップを許可してください。");
        setIsAuthenticating(false);
        return;
      }

      const pollInterval = setInterval(() => {
        try {
          if (popup.closed) {
            clearInterval(pollInterval);
            setTimeout(() => {
              setIsAuthenticating((prev) => {
                if (prev) {
                  console.log("[BoxBrowser] Popup closed, resetting auth state");
                }
                return false;
              });
            }, 1500);
          }
        } catch {
          // ignore
        }
      }, 500);

      return;
    }

    try {
      if (promptAsyncRef.current) {
        await promptAsyncRef.current();
      } else {
        console.error("[BoxBrowser] Auth request not ready");
        Alert.alert("エラー", "認証の準備ができていません。少々お待ちください。");
        setIsAuthenticating(false);
      }
    } catch (error) {
      console.error("[BoxBrowser] Auth error:", error);
      Alert.alert("認証エラー", "Box.comへのログインに失敗しました。");
      setIsAuthenticating(false);
    }
  }, [redirectUri, handleCodeExchange]);

  const handleLogout = useCallback(() => {
    Alert.alert("ログアウト", "Box.comからログアウトしますか？", [
      { text: "キャンセル", style: "cancel" },
      {
        text: "ログアウト",
        style: "destructive",
        onPress: () => {
          console.log("[BoxBrowser] Logging out");
          setAccessToken(null);
          setRefreshTokenStr(null);
          void clearTokens();
          setCurrentFolderId("0");
          setFolderStack([{ id: "0", name: "すべてのファイル" }]);
          setFolderItems([]);
          fadeAnim.setValue(0);
        },
      },
    ]);
  }, [fadeAnim, clearTokens]);

  const openFolder = useCallback(
    (folder: BoxItem) => {
      if (!accessToken) return;
      console.log("[BoxBrowser] Opening folder:", folder.name);
      setCurrentFolderId(folder.id);
      setFolderStack((prev) => [...prev, { id: folder.id, name: folder.name }]);
      void fetchFolderContents(folder.id, accessToken);
    },
    [accessToken, fetchFolderContents]
  );

  const goBack = useCallback(() => {
    if (folderStack.length <= 1 || !accessToken) return;
    const newStack = folderStack.slice(0, -1);
    setFolderStack(newStack);
    const parentId = newStack[newStack.length - 1].id;
    setCurrentFolderId(parentId);
    void fetchFolderContents(parentId, accessToken);
  }, [folderStack, accessToken, fetchFolderContents]);

  const handleFileSelect = useCallback(
    async (file: BoxItem) => {
      if (!accessToken) return;
      if (!file.name.toLowerCase().endsWith(".pdf")) {
        Alert.alert("非対応", "PDFファイルのみ対応しています。");
        return;
      }

      console.log("[BoxBrowser] Downloading file:", file.name);
      setIsDownloading(file.id);

      try {
        if (Platform.OS === "web") {
          const res = await fetch(
            `${BOX_API_BASE}/files/${file.id}/content`,
            {
              headers: { Authorization: `Bearer ${accessToken}` },
              redirect: "follow",
            }
          );

          if (!res.ok) throw new Error("Download failed");

          const blob = await res.blob();
          const blobUrl = URL.createObjectURL(blob);

          router.push({
            pathname: "/viewer",
            params: { uri: blobUrl, name: file.name },
          });
        } else {
          if (!ExpoFile || !Directory || !Paths) {
            throw new Error("File system not available");
          }
          const cacheDir = new Directory(Paths.cache, "box_downloads");
          if (!cacheDir.exists) {
            cacheDir.create({ intermediates: true });
          }

          const destFile = new ExpoFile(cacheDir, `box_${file.id}.pdf`);
          if (destFile.exists) {
            console.log("[BoxBrowser] Removing existing cached file");
            destFile.delete();
          }
          const downloaded = await ExpoFile.downloadFileAsync(
            `${BOX_API_BASE}/files/${file.id}/content`,
            destFile,
            {
              headers: { Authorization: `Bearer ${accessToken}` },
              idempotent: true,
            }
          );

          console.log("[BoxBrowser] File downloaded to:", downloaded.uri);

          router.push({
            pathname: "/viewer",
            params: { uri: downloaded.uri, name: file.name },
          });
        }
      } catch (error) {
        console.error("[BoxBrowser] Download error:", error);
        Alert.alert("エラー", "ファイルのダウンロードに失敗しました。");
      } finally {
        setIsDownloading(null);
      }
    },
    [accessToken]
  );

  const handleRefresh = useCallback(() => {
    if (!accessToken) return;
    void fetchFolderContents(currentFolderId, accessToken);
  }, [accessToken, currentFolderId, fetchFolderContents]);

  const copyRedirectUri = useCallback(() => {
    if (Platform.OS === "web") {
      navigator.clipboard?.writeText(redirectUri).catch(() => {});
    }
    Alert.alert("コピー", "リダイレクトURIをコピーしました");
  }, [redirectUri]);

  const searchBoxFiles = useCallback(
    async (query: string, token: string) => {
      const trimmed = query.trim();
      if (!trimmed) {
        setSearchResults(null);
        setIsSearching(false);
        return;
      }
      if (trimmed.length < 2) {
        console.log("[BoxBrowser] Query too short, skipping search");
        setSearchResults([]);
        setIsSearching(false);
        return;
      }
      console.log("[BoxBrowser] Searching for:", trimmed);
      setIsSearching(true);
      try {
        const searchParams: Record<string, string> = {
          query: trimmed,
          fields: "id,name,type,size,modified_at,path_collection",
          limit: "100",
          type: "file,folder",
        };
        if (currentFolderId !== "0") {
          searchParams.ancestor_folder_ids = currentFolderId;
        }
        const params = new URLSearchParams(searchParams);
        const url = `${BOX_API_BASE}/search?${params.toString()}`;
        console.log("[BoxBrowser] Search URL:", url);

        let currentToken = token;

        const doFetch = async (t: string) => {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              headers: { Authorization: `Bearer ${t}` },
              signal: controller.signal,
            });
            return res;
          } finally {
            clearTimeout(timeoutId);
          }
        };

        let res = await doFetch(currentToken);

        if (res.status === 401 && refreshTokenStr) {
          try {
            const newTokens = await refreshTokenMutation.mutateAsync({
              refreshToken: refreshTokenStr,
            });
            setAccessToken(newTokens.accessToken);
            setRefreshTokenStr(newTokens.refreshToken);
            void saveTokens(newTokens.accessToken, newTokens.refreshToken);
            currentToken = newTokens.accessToken;
            res = await doFetch(currentToken);
          } catch (refreshErr) {
            console.error("[BoxBrowser] Token refresh failed during search:", refreshErr);
            setSearchResults([]);
            setIsSearching(false);
            return;
          }
        }

        if (!res.ok) {
          const errorBody = await res.text().catch(() => "");
          console.error("[BoxBrowser] Search API error:", res.status, errorBody);
          setSearchResults([]);
          setIsSearching(false);
          return;
        }

        const data = await res.json();
        console.log("[BoxBrowser] Search results:", data.entries?.length ?? 0);
        setSearchResults(data.entries ?? []);
      } catch (error) {
        console.error("[BoxBrowser] Search error:", error);
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    },
    [currentFolderId, refreshTokenStr, refreshTokenMutation, saveTokens]
  );

  const accessTokenRef = useRef<string | null>(accessToken);
  accessTokenRef.current = accessToken;

  const searchBoxFilesRef = useRef(searchBoxFiles);
  searchBoxFilesRef.current = searchBoxFiles;

  useEffect(() => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }

    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults(null);
      setIsSearching(false);
      return;
    }
    if (trimmed.length < 2) {
      setIsSearching(false);
      setSearchResults([]);
      return;
    }
    if (!accessTokenRef.current) return;

    setIsSearching(true);
    const token = accessTokenRef.current;
    searchTimerRef.current = setTimeout(() => {
      void searchBoxFilesRef.current(trimmed, token);
    }, 600);

    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
    };
  }, [searchQuery]);

  const displayItems = useMemo(() => {
    if (searchQuery.trim() && searchResults !== null) return searchResults;
    return folderItems;
  }, [folderItems, searchQuery, searchResults]);

  const renderBreadcrumb = useCallback(() => {
    return (
      <View style={styles.breadcrumb}>
        {folderStack.map((item, index) => (
          <View key={item.id + index} style={styles.breadcrumbItem}>
            {index > 0 && (
              <ChevronRight size={14} color={Colors.textDim} strokeWidth={2} />
            )}
            <TouchableOpacity
              onPress={() => {
                if (index < folderStack.length - 1 && accessToken) {
                  const newStack = folderStack.slice(0, index + 1);
                  setFolderStack(newStack);
                  const targetId = newStack[newStack.length - 1].id;
                  setCurrentFolderId(targetId);
                  void fetchFolderContents(targetId, accessToken);
                }
              }}
              disabled={index === folderStack.length - 1}
            >
              <Text
                style={[
                  styles.breadcrumbText,
                  index === folderStack.length - 1 && styles.breadcrumbActive,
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
  }, [folderStack, accessToken, fetchFolderContents]);

  const getPathLabel = useCallback(
    (item: BoxItem): string | null => {
      if (!searchQuery.trim() || !item.path_collection?.entries) return null;
      const entries = item.path_collection.entries;
      if (entries.length <= 1) return null;
      const pathParts = entries.slice(1).map((e) => e.name);
      return pathParts.join(" / ");
    },
    [searchQuery]
  );

  const renderItem = useCallback(
    ({ item }: { item: BoxItem }) => {
      const isFolder = item.type === "folder";
      const isPdf = item.name.toLowerCase().endsWith(".pdf");
      const downloading = isDownloading === item.id;
      const pathLabel = getPathLabel(item);

      return (
        <TouchableOpacity
          style={[styles.fileRow, !isFolder && !isPdf && styles.fileRowDisabled]}
          onPress={() => (isFolder ? openFolder(item) : handleFileSelect(item))}
          activeOpacity={0.65}
          disabled={downloading || (!isFolder && !isPdf)}
          testID={`box-item-${item.id}`}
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
            {pathLabel ? (
              <Text style={styles.filePathLabel} numberOfLines={1}>
                📁 {pathLabel}
              </Text>
            ) : null}
            <Text style={styles.fileMeta}>
              {isFolder ? "フォルダ" : formatFileSize(item.size)} ·{" "}
              {formatDate(item.modified_at)}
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
    [isDownloading, openFolder, handleFileSelect, getPathLabel]
  );

  if (isRestoringSession) {
    return (
      <View style={styles.container}>
        <Stack.Screen
          options={{
            title: "Box.com",
            headerStyle: { backgroundColor: Colors.surface },
            headerTintColor: Colors.text,
            headerLeft: () => (
              <TouchableOpacity
                onPress={() => router.back()}
                style={styles.headerBtn}
              >
                <ChevronLeft size={24} color={Colors.text} />
              </TouchableOpacity>
            ),
          }}
        />
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#0061D5" />
          <Text style={styles.loadingText}>セッション復元中...</Text>
        </View>
      </View>
    );
  }

  if (!accessToken) {
    return (
      <View style={styles.container}>
        <Stack.Screen
          options={{
            title: "Box.com",
            headerStyle: { backgroundColor: Colors.surface },
            headerTintColor: Colors.text,
            headerLeft: () => (
              <TouchableOpacity
                onPress={() => router.back()}
                style={styles.headerBtn}
              >
                <ChevronLeft size={24} color={Colors.text} />
              </TouchableOpacity>
            ),
          }}
        />
        <View style={styles.authContainer}>
          <View style={styles.boxLogoContainer}>
            <Cloud size={48} color="#0061D5" strokeWidth={1.5} />
          </View>
          <Text style={styles.authTitle}>Box.comに接続</Text>
          <Text style={styles.authDesc}>
            Box内のPDFファイルにアクセスして{"\n"}実寸プレビューできます
          </Text>

          {isAuthenticating || exchangeTokenMutation.isPending ? (
            <View style={styles.authLoading}>
              <ActivityIndicator size="large" color="#0061D5" />
              <Text style={styles.authLoadingText}>
                {exchangeTokenMutation.isPending ? "トークン取得中..." : "認証中..."}
              </Text>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.authButton, Platform.OS !== 'web' && !nativeRequest && styles.authButtonDisabled]}
              onPress={handleAuth}
              activeOpacity={0.8}
              disabled={Platform.OS !== 'web' && !nativeRequest}
              testID="box-auth-button"
            >
              <Lock size={18} color={Colors.white} strokeWidth={2} />
              <Text style={styles.authButtonText}>Boxにログイン</Text>
            </TouchableOpacity>
          )}

          {exchangeTokenMutation.isError && (
            <Text style={styles.errorText}>
              認証に失敗しました。再試行してください。
            </Text>
          )}

          <TouchableOpacity
            style={styles.infoToggle}
            onPress={() => setShowRedirectInfo(!showRedirectInfo)}
          >
            <Info size={14} color={Colors.textDim} strokeWidth={2} />
            <Text style={styles.infoToggleText}>
              {showRedirectInfo ? "設定情報を閉じる" : "設定情報を表示"}
            </Text>
          </TouchableOpacity>

          {showRedirectInfo && (
            <View style={styles.debugInfo}>
              <Text style={styles.debugLabel}>Client ID:</Text>
              <Text style={styles.debugValue} selectable>
                {BOX_CLIENT_ID || "未設定"}
              </Text>
              <Text style={styles.debugLabel}>リダイレクトURI (Boxに登録してください):</Text>
              <TouchableOpacity
                style={styles.copyRow}
                onPress={copyRedirectUri}
              >
                <Text style={styles.debugValueUri} selectable numberOfLines={3}>
                  {redirectUri}
                </Text>
                <Copy size={14} color={Colors.accent} strokeWidth={2} />
              </TouchableOpacity>
              <Text style={styles.debugHint}>
                ↑ このURIをBox Developer ConsoleのOAuth 2.0 Redirect URIに追加してください
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: "Box.com",
          headerStyle: { backgroundColor: Colors.surface },
          headerTintColor: Colors.text,
          headerLeft: () =>
            folderStack.length > 1 ? (
              <TouchableOpacity onPress={goBack} style={styles.headerBtn}>
                <ChevronLeft size={24} color={Colors.text} />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                onPress={() => router.back()}
                style={styles.headerBtn}
              >
                <ChevronLeft size={24} color={Colors.text} />
              </TouchableOpacity>
            ),
          headerRight: () => (
            <View style={styles.headerRightRow}>
              <TouchableOpacity onPress={handleRefresh} style={styles.headerBtn}>
                <RefreshCw size={18} color={Colors.textSecondary} strokeWidth={2} />
              </TouchableOpacity>
              <TouchableOpacity onPress={handleLogout} style={styles.headerBtn}>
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
            placeholder="サブフォルダ含めて検索..."
            placeholderTextColor={Colors.textDim}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
            autoCorrect={false}
            testID="box-search-input"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery("")} hitSlop={8}>
              <X size={16} color={Colors.textDim} strokeWidth={2} />
            </TouchableOpacity>
          )}
        </View>

        {isLoadingFolder ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={Colors.accent} />
            <Text style={styles.loadingText}>読み込み中...</Text>
          </View>
        ) : isSearching ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={Colors.accent} />
            <Text style={styles.loadingText}>検索中...</Text>
          </View>
        ) : (
          <FlatList
            data={displayItems}
            renderItem={renderItem}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: insets.bottom + 16 },
            ]}
            ListEmptyComponent={
              <View style={styles.emptyState}>
                {searchQuery.trim() ? (
                  <>
                    <Search size={40} color={Colors.textDim} strokeWidth={1.5} />
                    <Text style={styles.emptyText}>「{searchQuery}」に一致するファイルがありません</Text>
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
  authContainer: {
    flex: 1,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    paddingHorizontal: 32,
  },
  boxLogoContainer: {
    width: 96,
    height: 96,
    borderRadius: 28,
    backgroundColor: "#0061D5" + "18",
    alignItems: "center" as const,
    justifyContent: "center" as const,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: "#0061D5" + "30",
  },
  authTitle: {
    fontSize: 24,
    fontWeight: "700" as const,
    color: Colors.text,
    marginBottom: 10,
  },
  authDesc: {
    fontSize: 15,
    color: Colors.textSecondary,
    textAlign: "center" as const,
    lineHeight: 22,
    marginBottom: 36,
  },
  authButton: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: "#0061D5",
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 32,
    gap: 10,
    minWidth: 220,
    ...Platform.select({
      ios: {
        shadowColor: "#0061D5",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 10,
      },
      android: { elevation: 6 },
      default: {},
    }),
  },
  authButtonDisabled: {
    opacity: 0.5,
  },
  authButtonText: {
    fontSize: 17,
    fontWeight: "600" as const,
    color: Colors.white,
  },
  authLoading: {
    alignItems: "center" as const,
    gap: 12,
  },
  authLoadingText: {
    fontSize: 15,
    color: Colors.textSecondary,
    fontWeight: "500" as const,
  },
  infoToggle: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 6,
    marginTop: 24,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  infoToggleText: {
    fontSize: 12,
    color: Colors.textDim,
  },
  debugInfo: {
    marginTop: 8,
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    width: "100%" as const,
  },
  debugLabel: {
    fontSize: 11,
    fontWeight: "600" as const,
    color: Colors.textSecondary,
    marginBottom: 4,
    marginTop: 8,
  },
  debugValue: {
    fontSize: 12,
    color: Colors.text,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  debugValueUri: {
    fontSize: 11,
    color: Colors.accent,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    flex: 1,
  },
  copyRow: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    backgroundColor: Colors.background,
    borderRadius: 8,
    padding: 10,
    marginTop: 4,
  },
  debugHint: {
    fontSize: 11,
    color: Colors.amber,
    marginTop: 8,
    lineHeight: 16,
  },
  errorText: {
    fontSize: 13,
    color: Colors.danger,
    marginTop: 12,
    textAlign: "center" as const,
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
  filePathLabel: {
    fontSize: 11,
    color: Colors.textDim,
    marginBottom: 2,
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
});
