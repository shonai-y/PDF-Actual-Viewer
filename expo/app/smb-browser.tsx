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
import { trpc } from "@/lib/trpc";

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

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}

export default function SmbBrowserScreen() {
  const insets = useSafeAreaInsets();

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

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const connectToServerRef = useRef<((conn: SmbConnection) => Promise<void>) | null>(null);

  const listDirMutation = trpc.smb.listDirectory.useMutation();
  const downloadMutation = trpc.smb.downloadFile.useMutation();

  useEffect(() => {
    const loadConnections = async () => {
      try {
        const stored = await SecureStore.getItemAsync(CONNECTIONS_STORE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as SmbConnection[];
          console.log("[SMBBrowser] Loaded", parsed.length, "saved connections");
          setConnections(parsed);
        }
      } catch (e) {
        console.error("[SMBBrowser] Failed to load connections:", e);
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
    if (!formAddress.trim() || !formShare.trim() || !formUsername.trim()) {
      Alert.alert("入力エラー", "サーバーアドレス、共有名、ユーザー名は必須です。");
      return;
    }

    const conn: SmbConnection = {
      id: editingId ?? generateId(),
      name: formName.trim() || `${formAddress.trim()}\\${formShare.trim()}`,
      address: formAddress.trim(),
      shareName: formShare.trim(),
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
    async (conn: SmbConnection, path: string) => {
      console.log("[SMBBrowser] Fetching directory:", path || "(root)");
      setIsLoadingDir(true);
      try {
        const result = await listDirMutation.mutateAsync({
          address: conn.address,
          shareName: conn.shareName,
          domain: conn.domain,
          username: conn.username,
          password: conn.password,
          path,
        });
        console.log("[SMBBrowser] Got", result.entries.length, "items");
        setItems(result.entries);
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("[SMBBrowser] Error listing directory:", errMsg);
        Alert.alert("エラー", errMsg);
      } finally {
        setIsLoadingDir(false);
      }
    },
    [listDirMutation]
  );

  const connectToServer = useCallback(
    async (conn: SmbConnection): Promise<void> => {
      console.log("[SMBBrowser] Connecting to:", conn.address, "\\", conn.shareName);
      setIsConnecting(true);
      setActiveConnection(conn);
      setCurrentPath("");
      setPathStack([{ path: "", name: conn.name }]);
      setItems([]);
      setSearchQuery("");

      try {
        const result = await listDirMutation.mutateAsync({
          address: conn.address,
          shareName: conn.shareName,
          domain: conn.domain,
          username: conn.username,
          password: conn.password,
          path: "",
        });
        console.log("[SMBBrowser] Connected, got", result.entries.length, "items");
        setItems(result.entries);
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }).start();
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("[SMBBrowser] Connection failed:", errMsg);
        setActiveConnection(null);
        Alert.alert("接続エラー", errMsg);
      } finally {
        setIsConnecting(false);
      }
    },
    [listDirMutation, fadeAnim]
  );

  connectToServerRef.current = connectToServer;

  const openFolder = useCallback(
    (item: SmbItem) => {
      if (!activeConnection) return;
      const newPath = currentPath ? `${currentPath}\\${item.name}` : item.name;
      console.log("[SMBBrowser] Opening folder:", newPath);
      setCurrentPath(newPath);
      setPathStack((prev) => [...prev, { path: newPath, name: item.name }]);
      setSearchQuery("");
      void fetchDirectory(activeConnection, newPath);
    },
    [activeConnection, currentPath, fetchDirectory]
  );

  const goBack = useCallback(() => {
    if (pathStack.length <= 1 || !activeConnection) return;
    const newStack = pathStack.slice(0, -1);
    setPathStack(newStack);
    const parentPath = newStack[newStack.length - 1].path;
    setCurrentPath(parentPath);
    setSearchQuery("");
    void fetchDirectory(activeConnection, parentPath);
  }, [pathStack, activeConnection, fetchDirectory]);

  const handleRefresh = useCallback(() => {
    if (!activeConnection) return;
    void fetchDirectory(activeConnection, currentPath);
  }, [activeConnection, currentPath, fetchDirectory]);

  const disconnect = useCallback(() => {
    console.log("[SMBBrowser] Disconnecting");
    setActiveConnection(null);
    setCurrentPath("");
    setPathStack([]);
    setItems([]);
    setSearchQuery("");
    fadeAnim.setValue(0);
  }, [fadeAnim]);

  const handleFileSelect = useCallback(
    async (item: SmbItem) => {
      if (!activeConnection) return;
      if (!item.name.toLowerCase().endsWith(".pdf")) {
        Alert.alert("非対応", "PDFファイルのみ対応しています。");
        return;
      }

      const filePath = currentPath ? `${currentPath}\\${item.name}` : item.name;
      console.log("[SMBBrowser] Downloading file:", filePath);
      setIsDownloading(item.name);

      try {
        const result = await downloadMutation.mutateAsync({
          address: activeConnection.address,
          shareName: activeConnection.shareName,
          domain: activeConnection.domain,
          username: activeConnection.username,
          password: activeConnection.password,
          filePath,
        });

        console.log("[SMBBrowser] Downloaded, size:", result.size);

        if (Platform.OS === "web") {
          const binaryStr = atob(result.base64);
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: "application/pdf" });
          const blobUrl = URL.createObjectURL(blob);
          router.push({ pathname: "/viewer", params: { uri: blobUrl, name: item.name } });
        } else {
          let ExpoFile: typeof import("expo-file-system").File | null = null;
          let Directory: typeof import("expo-file-system").Directory | null = null;
          let Paths: typeof import("expo-file-system").Paths | null = null;
          try {
            const fs = require("expo-file-system");
            ExpoFile = fs.File;
            Directory = fs.Directory;
            Paths = fs.Paths;
          } catch {
            throw new Error("File system not available");
          }

          if (!ExpoFile || !Directory || !Paths) throw new Error("File system not available");

          const cacheDir = new Directory(Paths.cache, "smb_downloads");
          if (!cacheDir.exists) {
            cacheDir.create({ intermediates: true });
          }

          const safeName = item.name.replace(/[^a-zA-Z0-9._-]/g, "_");
          const destFile = new ExpoFile(cacheDir, `smb_${safeName}`);
          if (destFile.exists) destFile.delete();

          const binaryStr = atob(result.base64);
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
          }
          destFile.write(bytes);

          console.log("[SMBBrowser] File saved to:", destFile.uri);
          router.push({ pathname: "/viewer", params: { uri: destFile.uri, name: item.name } });
        }
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("[SMBBrowser] Download error:", errMsg);
        Alert.alert("エラー", `ファイルのダウンロードに失敗しました: ${errMsg}`);
      } finally {
        setIsDownloading(null);
      }
    },
    [activeConnection, currentPath, downloadMutation]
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
                  void fetchDirectory(activeConnection, targetPath);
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
              <Text style={styles.formLabel}>共有名 <Text style={styles.formRequired}>*</Text></Text>
              <TextInput
                style={styles.formInput}
                value={formShare}
                onChangeText={setFormShare}
                placeholder="例: shared, Documents"
                placeholderTextColor={Colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                testID="smb-form-share"
              />
              <Text style={styles.formHint}>Windowsサーバーの共有フォルダ名</Text>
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
          <Text style={styles.loadingText}>接続中...</Text>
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
});
