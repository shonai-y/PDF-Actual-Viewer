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
import {
  Folder,
  FileText,
  ChevronLeft,
  ChevronRight,
  Cloud,
  LogOut,
  Lock,
} from "lucide-react-native";
import { Colors } from "@/constants/colors";
import {
  BoxFile,
  MOCK_BOX_FOLDERS,
  MOCK_BOX_FILES,
  formatFileSize,
  formatDate,
} from "@/mocks/box-files";

type AuthState = "idle" | "authenticating" | "authenticated";

export default function BoxBrowserScreen() {
  const insets = useSafeAreaInsets();
  const [authState, setAuthState] = useState<AuthState>("idle");
  const [currentFolderId, setCurrentFolderId] = useState<string>("root");
  const [folderStack, setFolderStack] = useState<{ id: string; name: string }[]>([
    { id: "root", name: "すべてのファイル" },
  ]);
  const [isDownloading, setIsDownloading] = useState<string | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const simulateAuth = useCallback(() => {
    console.log("[BoxBrowser] Starting simulated OAuth flow");
    setAuthState("authenticating");
    setTimeout(() => {
      setAuthState("authenticated");
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 400,
        useNativeDriver: true,
      }).start();
      console.log("[BoxBrowser] OAuth simulation complete");
    }, 1800);
  }, [fadeAnim]);

  const handleLogout = useCallback(() => {
    Alert.alert("ログアウト", "Box.comからログアウトしますか？", [
      { text: "キャンセル", style: "cancel" },
      {
        text: "ログアウト",
        style: "destructive",
        onPress: () => {
          console.log("[BoxBrowser] Logging out");
          setAuthState("idle");
          setCurrentFolderId("root");
          setFolderStack([{ id: "root", name: "すべてのファイル" }]);
          fadeAnim.setValue(0);
        },
      },
    ]);
  }, [fadeAnim]);

  const currentItems = useMemo(() => {
    const folders = MOCK_BOX_FOLDERS.filter((f) => f.parent_id === currentFolderId);
    const files = MOCK_BOX_FILES.filter((f) => f.parent_id === currentFolderId);
    return [...folders, ...files];
  }, [currentFolderId]);

  const openFolder = useCallback(
    (folder: BoxFile) => {
      console.log("[BoxBrowser] Opening folder:", folder.name);
      setCurrentFolderId(folder.id);
      setFolderStack((prev) => [...prev, { id: folder.id, name: folder.name }]);
    },
    []
  );

  const goBack = useCallback(() => {
    if (folderStack.length <= 1) return;
    const newStack = folderStack.slice(0, -1);
    setFolderStack(newStack);
    setCurrentFolderId(newStack[newStack.length - 1].id);
  }, [folderStack]);

  const handleFileSelect = useCallback((file: BoxFile) => {
    console.log("[BoxBrowser] File selected:", file.name);
    setIsDownloading(file.id);

    setTimeout(() => {
      setIsDownloading(null);
      Alert.alert(
        "疑似シミュレーション",
        `「${file.name}」を選択しました。\n\n実際のBox API連携時は、ここでファイルをダウンロードしてビューアーで開きます。\n\n現在はデモモードのため、ローカルファイルピッカーからPDFを選択してください。`,
        [
          { text: "OK" },
        ]
      );
    }, 1200);
  }, []);

  const renderBreadcrumb = useCallback(() => {
    return (
      <View style={styles.breadcrumb}>
        {folderStack.map((item, index) => (
          <View key={item.id} style={styles.breadcrumbItem}>
            {index > 0 && (
              <ChevronRight size={14} color={Colors.textDim} strokeWidth={2} />
            )}
            <TouchableOpacity
              onPress={() => {
                if (index < folderStack.length - 1) {
                  const newStack = folderStack.slice(0, index + 1);
                  setFolderStack(newStack);
                  setCurrentFolderId(newStack[newStack.length - 1].id);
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
  }, [folderStack]);

  const renderItem = useCallback(
    ({ item }: { item: BoxFile }) => {
      const isFolder = item.type === "folder";
      const downloading = isDownloading === item.id;

      return (
        <TouchableOpacity
          style={styles.fileRow}
          onPress={() => (isFolder ? openFolder(item) : handleFileSelect(item))}
          activeOpacity={0.65}
          disabled={downloading}
          testID={`box-item-${item.id}`}
        >
          <View
            style={[
              styles.fileIcon,
              {
                backgroundColor: isFolder
                  ? Colors.amber + "18"
                  : Colors.accent + "18",
              },
            ]}
          >
            {isFolder ? (
              <Folder size={20} color={Colors.amber} strokeWidth={2} />
            ) : (
              <FileText size={20} color={Colors.accent} strokeWidth={2} />
            )}
          </View>
          <View style={styles.fileInfo}>
            <Text style={styles.fileName} numberOfLines={1}>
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

  if (authState === "idle" || authState === "authenticating") {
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

          {authState === "authenticating" ? (
            <View style={styles.authLoading}>
              <ActivityIndicator size="large" color="#0061D5" />
              <Text style={styles.authLoadingText}>認証中...</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.authButton}
              onPress={simulateAuth}
              activeOpacity={0.8}
              testID="box-auth-button"
            >
              <Lock size={18} color={Colors.white} strokeWidth={2} />
              <Text style={styles.authButtonText}>Boxにログイン</Text>
            </TouchableOpacity>
          )}

          <Text style={styles.authNote}>
            Client ID: {process.env.EXPO_PUBLIC_BOX_CLIENT_ID ? "設定済み ✓" : "未設定"}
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
            <TouchableOpacity onPress={handleLogout} style={styles.headerBtn}>
              <LogOut size={20} color={Colors.textSecondary} strokeWidth={2} />
            </TouchableOpacity>
          ),
        }}
      />

      <Animated.View style={[styles.content, { opacity: fadeAnim }]}>
        {renderBreadcrumb()}

        <FlatList
          data={currentItems}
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

        <View style={[styles.demoBanner, { bottom: insets.bottom + 12 }]}>
          <Text style={styles.demoBannerText}>
            デモモード — 疑似シミュレーション中
          </Text>
        </View>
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
  demoBanner: {
    position: "absolute" as const,
    left: 16,
    right: 16,
    backgroundColor: Colors.amber + "20",
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 14,
    alignItems: "center" as const,
    borderWidth: 1,
    borderColor: Colors.amber + "40",
  },
  demoBannerText: {
    fontSize: 12,
    color: Colors.amber,
    fontWeight: "600" as const,
  },
});
