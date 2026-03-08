import React, { useState, useCallback, useMemo, useRef } from "react";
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
} from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as WebBrowser from "expo-web-browser";
import * as Linking from "expo-linking";
import { File as ExpoFile, Directory, Paths } from "expo-file-system";
import {
  Folder,
  FileText,
  ChevronLeft,
  ChevronRight,
  Cloud,
  LogOut,
  Lock,
  RefreshCw,
} from "lucide-react-native";
import { Colors } from "@/constants/colors";
import { trpc } from "@/lib/trpc";
import { formatFileSize, formatDate } from "@/mocks/box-files";

WebBrowser.maybeCompleteAuthSession();

const BOX_CLIENT_ID = process.env.EXPO_PUBLIC_BOX_CLIENT_ID ?? "";
const BOX_AUTH_URL = "https://account.box.com/api/oauth2/authorize";
const BOX_API_BASE = "https://api.box.com/2.0";
const API_BASE_URL = process.env.EXPO_PUBLIC_RORK_API_BASE_URL ?? "";

interface BoxItem {
  id: string;
  name: string;
  type: "file" | "folder";
  size: number;
  modified_at: string;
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
  const [currentFolderId, setCurrentFolderId] = useState<string>("0");
  const [folderStack, setFolderStack] = useState<{ id: string; name: string }[]>([
    { id: "0", name: "すべてのファイル" },
  ]);
  const [folderItems, setFolderItems] = useState<BoxItem[]>([]);
  const [isLoadingFolder, setIsLoadingFolder] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<string | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const exchangeTokenMutation = trpc.box.exchangeToken.useMutation();
  const refreshTokenMutation = trpc.box.refreshToken.useMutation();

  const appRedirectUri = useMemo(() => {
    return Linking.createURL("auth/box");
  }, []);

  const backendRedirectUri = useMemo(() => {
    return `${API_BASE_URL}/api/auth/box/callback`;
  }, []);

  const fetchFolderContents = useCallback(
    async (folderId: string, token: string) => {
      console.log("[BoxBrowser] Fetching folder:", folderId);
      setIsLoadingFolder(true);
      try {
        const response = await fetch(
          `${BOX_API_BASE}/folders/${folderId}/items?fields=id,name,type,size,modified_at&limit=100`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );

        if (response.status === 401) {
          console.log("[BoxBrowser] Token expired, attempting refresh");
          if (refreshTokenStr) {
            try {
              const newTokens = await refreshTokenMutation.mutateAsync({
                refreshToken: refreshTokenStr,
              });
              setAccessToken(newTokens.accessToken);
              setRefreshTokenStr(newTokens.refreshToken);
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
              Alert.alert("セッション期限切れ", "再度ログインしてください。");
              return;
            }
          }
          setAccessToken(null);
          Alert.alert("セッション期限切れ", "再度ログインしてください。");
          return;
        }

        if (!response.ok) {
          throw new Error(`API error: ${response.status}`);
        }

        const data: BoxFolderResponse = await response.json();
        console.log("[BoxBrowser] Got", data.entries?.length ?? 0, "items");
        setFolderItems(data.entries ?? []);
      } catch (error) {
        console.error("[BoxBrowser] Error fetching folder:", error);
        Alert.alert("エラー", "フォルダの読み込みに失敗しました。");
      } finally {
        setIsLoadingFolder(false);
      }
    },
    [refreshTokenStr, refreshTokenMutation]
  );

  const handleAuth = useCallback(async () => {
    console.log("[BoxBrowser] Starting OAuth flow");
    console.log("[BoxBrowser] Redirect URI:", backendRedirectUri);
    setIsAuthenticating(true);

    try {
      const authUrl =
        `${BOX_AUTH_URL}?client_id=${BOX_CLIENT_ID}` +
        `&redirect_uri=${encodeURIComponent(backendRedirectUri)}` +
        `&response_type=code`;

      console.log("[BoxBrowser] Opening auth URL with backend redirect:", backendRedirectUri);
      const result = await WebBrowser.openAuthSessionAsync(authUrl, appRedirectUri);

      if (result.type === "success" && result.url) {
        console.log("[BoxBrowser] Auth redirect received");
        const url = new URL(result.url);
        const code =
          url.searchParams.get("code") ??
          new URLSearchParams(url.hash?.substring(1) ?? "").get("code") ??
          (() => {
            const match = result.url.match(/[?&]code=([^&]+)/);
            return match ? match[1] : null;
          })();

        if (code) {
          console.log("[BoxBrowser] Got auth code, exchanging for token");
          const tokenData = await exchangeTokenMutation.mutateAsync({
            code,
            redirectUri: backendRedirectUri,
          });

          setAccessToken(tokenData.accessToken);
          setRefreshTokenStr(tokenData.refreshToken);

          Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 400,
            useNativeDriver: true,
          }).start();

          void fetchFolderContents("0", tokenData.accessToken);
          console.log("[BoxBrowser] Auth complete");
        } else {
          console.error("[BoxBrowser] No auth code in redirect");
          Alert.alert("エラー", "認証コードの取得に失敗しました。");
        }
      } else {
        console.log("[BoxBrowser] Auth cancelled or failed:", result.type);
      }
    } catch (error) {
      console.error("[BoxBrowser] Auth error:", error);
      Alert.alert("認証エラー", "Box.comへのログインに失敗しました。");
    } finally {
      setIsAuthenticating(false);
    }
  }, [appRedirectUri, backendRedirectUri, exchangeTokenMutation, fadeAnim, fetchFolderContents]);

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
          setCurrentFolderId("0");
          setFolderStack([{ id: "0", name: "すべてのファイル" }]);
          setFolderItems([]);
          fadeAnim.setValue(0);
        },
      },
    ]);
  }, [fadeAnim]);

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
          const response = await fetch(
            `${BOX_API_BASE}/files/${file.id}/content`,
            {
              headers: { Authorization: `Bearer ${accessToken}` },
              redirect: "follow",
            }
          );

          if (!response.ok) throw new Error("Download failed");

          const blob = await response.blob();
          const blobUrl = URL.createObjectURL(blob);

          router.push({
            pathname: "/viewer",
            params: { uri: blobUrl, name: file.name },
          });
        } else {
          const cacheDir = new Directory(Paths.cache, "box_downloads");
          if (!cacheDir.exists) {
            cacheDir.create({ intermediates: true });
          }

          const destFile = new ExpoFile(cacheDir, `box_${file.id}.pdf`);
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

  const renderItem = useCallback(
    ({ item }: { item: BoxItem }) => {
      const isFolder = item.type === "folder";
      const isPdf = item.name.toLowerCase().endsWith(".pdf");
      const downloading = isDownloading === item.id;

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
    [isDownloading, openFolder, handleFileSelect]
  );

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
              style={styles.authButton}
              onPress={handleAuth}
              activeOpacity={0.8}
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

          <Text style={styles.authNote}>
            Client ID:{" "}
            {BOX_CLIENT_ID ? "設定済み ✓" : "未設定"}
          </Text>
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

        {isLoadingFolder ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={Colors.accent} />
            <Text style={styles.loadingText}>読み込み中...</Text>
          </View>
        ) : (
          <FlatList
            data={folderItems}
            renderItem={renderItem}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: insets.bottom + 16 },
            ]}
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <Folder size={40} color={Colors.textDim} strokeWidth={1.5} />
                <Text style={styles.emptyText}>このフォルダは空です</Text>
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
  authNote: {
    fontSize: 12,
    color: Colors.textDim,
    marginTop: 24,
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
