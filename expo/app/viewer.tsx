import React, { useState, useRef, useCallback, useEffect, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
  Platform,
  ActivityIndicator,
} from "react-native";
import { useLocalSearchParams, Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { File as ExpoFile } from "expo-file-system";
import {
  ZoomIn,
  ZoomOut,
  Ruler,
  Maximize2,
  Minimize2,
  Columns,
  ChevronLeft,
  ChevronRight,
} from "lucide-react-native";
import { Colors } from "@/constants/colors";
import { getPDFViewerHTML } from "@/utils/pdf-html";

interface PDFInfo {
  numPages: number;
  pageWidth: number;
  pageHeight: number;
  fitWidthScale: number;
  currentScale: number;
}

interface PDFMessage {
  type: string;
  [key: string]: unknown;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    for (let j = 0; j < chunk.length; j++) {
      binary += String.fromCharCode(chunk[j]);
    }
  }
  return btoa(binary);
}

async function readFileAsBase64(uri: string): Promise<string> {
  console.log("[readFileAsBase64] Platform:", Platform.OS, "URI:", uri);
  if (Platform.OS === "web") {
    const response = await fetch(uri);
    const blob = await response.blob();
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string;
        const base64 = result.split(",")[1];
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  const file = new ExpoFile(uri);
  const bytes = await file.bytes();
  return uint8ToBase64(bytes);
}

function getActualSizeScale(): number {
  if (Platform.OS === "web") {
    return 96 / 72;
  }
  const baseDPI = Platform.OS === "ios" ? 163 : 160;
  return baseDPI / 72;
}

export default function PDFActualViewerScreen() {
  const params = useLocalSearchParams<{ uri: string; name: string }>();
  const insets = useSafeAreaInsets();

  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pdfInfo, setPdfInfo] = useState<PDFInfo | null>(null);
  const [currentScale, setCurrentScale] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);

  const webViewRef = useRef<WebView>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const base64Ref = useRef<string>("");
  const viewerReadyRef = useRef<boolean>(false);
  const toolbarOpacity = useRef(new Animated.Value(1)).current;

  const htmlContent = useMemo(() => getPDFViewerHTML(Colors.background), []);
  const actualSizeScale = useMemo(() => getActualSizeScale(), []);
  const fileName = params.name ?? "document.pdf";

  const sendToViewer = useCallback((msg: object) => {
    const str = JSON.stringify(msg);
    console.log("[PDFViewer] Sending message:", msg);
    if (Platform.OS === "web") {
      iframeRef.current?.contentWindow?.postMessage(str, "*");
    } else {
      webViewRef.current?.postMessage(str);
    }
  }, []);

  const tryLoadPDF = useCallback(() => {
    if (base64Ref.current && viewerReadyRef.current) {
      console.log("[PDFViewer] Sending PDF data, length:", base64Ref.current.length);
      sendToViewer({ type: "loadPDF", base64: base64Ref.current });
    }
  }, [sendToViewer]);

  useEffect(() => {
    if (!params.uri) return;
    console.log("[PDFViewer] Reading file:", params.uri);
    readFileAsBase64(params.uri)
      .then((b64) => {
        console.log("[PDFViewer] File read OK, base64 length:", b64.length);
        base64Ref.current = b64;
        tryLoadPDF();
      })
      .catch((err) => {
        console.error("[PDFViewer] Error reading file:", err);
        setLoadError("ファイルの読み込みに失敗しました");
        setIsLoading(false);
      });
  }, [params.uri, tryLoadPDF]);

  const handlePDFMessage = useCallback(
    (data: PDFMessage) => {
      console.log("[PDFViewer] Received message:", data.type);
      switch (data.type) {
        case "ready":
          viewerReadyRef.current = true;
          tryLoadPDF();
          break;
        case "pdfInfo":
          setPdfInfo({
            numPages: data.numPages as number,
            pageWidth: data.pageWidth as number,
            pageHeight: data.pageHeight as number,
            fitWidthScale: data.fitWidthScale as number,
            currentScale: data.currentScale as number,
          });
          setCurrentScale(data.currentScale as number);
          setCurrentPage((data.currentPage as number) ?? 1);
          setIsLoading(false);
          break;
        case "scaleChanged":
          setCurrentScale(data.scale as number);
          break;
        case "pageChanged":
          setCurrentPage(data.page as number);
          break;
        case "error":
          setLoadError(data.message as string);
          setIsLoading(false);
          break;
        case "renderComplete":
          if (data.page) setCurrentPage(data.page as number);
          break;
      }
    },
    [tryLoadPDF]
  );

  const handleWebViewMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      try {
        const data = JSON.parse(event.nativeEvent.data) as PDFMessage;
        handlePDFMessage(data);
      } catch (e) {
        console.error("[PDFViewer] Failed to parse WebView message:", e);
      }
    },
    [handlePDFMessage]
  );

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const handler = (event: MessageEvent) => {
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (data && data.type) handlePDFMessage(data as PDFMessage);
      } catch {}
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [handlePDFMessage]);

  const zoomIn = useCallback(() => {
    sendToViewer({ type: "setScale", scale: currentScale * 1.25 });
  }, [currentScale, sendToViewer]);

  const zoomOut = useCallback(() => {
    sendToViewer({ type: "setScale", scale: currentScale * 0.8 });
  }, [currentScale, sendToViewer]);

  const fitWidth = useCallback(() => {
    sendToViewer({ type: "fitWidth" });
  }, [sendToViewer]);

  const setActualSize = useCallback(() => {
    console.log("[PDFViewer] Setting actual size, scale:", actualSizeScale);
    sendToViewer({ type: "setScale", scale: actualSizeScale });
  }, [actualSizeScale, sendToViewer]);

  const goToPrevPage = useCallback(() => {
    if (currentPage > 1) {
      sendToViewer({ type: "goToPage", page: currentPage - 1 });
    }
  }, [currentPage, sendToViewer]);

  const goToNextPage = useCallback(() => {
    if (pdfInfo && currentPage < pdfInfo.numPages) {
      sendToViewer({ type: "goToPage", page: currentPage + 1 });
    }
  }, [currentPage, pdfInfo, sendToViewer]);

  const scalePercent = useMemo(() => {
    if (!pdfInfo) return "---";
    return `${Math.round((currentScale / actualSizeScale) * 100)}%`;
  }, [currentScale, actualSizeScale, pdfInfo]);

  const isAtActualSize = useMemo(() => {
    return Math.abs(currentScale - actualSizeScale) < 0.01;
  }, [currentScale, actualSizeScale]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      if (next) {
        Animated.timing(toolbarOpacity, { toValue: 0, duration: 300, useNativeDriver: true })
          .start();
      } else {
        Animated.timing(toolbarOpacity, { toValue: 1, duration: 200, useNativeDriver: true }).start();
      }
      return next;
    });
  }, [toolbarOpacity]);

  const renderViewer = () => {
    if (Platform.OS === "web") {
      return (
        <View style={styles.webViewContainer}>
          <iframe
            ref={(ref: HTMLIFrameElement | null) => { iframeRef.current = ref; }}
            srcDoc={htmlContent}
            style={{ width: "100%", height: "100%", border: "none", backgroundColor: Colors.background }}
          />
        </View>
      );
    }
    return (
      <WebView
        ref={webViewRef}
        source={{ html: htmlContent }}
        style={styles.webView}
        onMessage={handleWebViewMessage}
        originWhitelist={["*"]}
        javaScriptEnabled
        domStorageEnabled
        allowFileAccess
        allowFileAccessFromFileURLs
        mixedContentMode="always"
        scrollEnabled={false}
        bounces={false}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
      />
    );
  };

  if (loadError) {
    return (
      <View style={styles.centerContainer}>
        <Stack.Screen options={{ title: "エラー" }} />
        <Text style={styles.errorText}>{loadError}</Text>
        <TouchableOpacity style={styles.retryButton} onPress={() => router.back()} testID="go-back-button">
          <Text style={styles.retryButtonText}>戻る</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const totalPages = pdfInfo?.numPages ?? 0;
  const hasPrev = currentPage > 1;
  const hasNext = currentPage < totalPages;

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          headerShown: !isFullscreen,
          gestureEnabled: false,
          title: fileName.length > 24 ? fileName.substring(0, 24) + "..." : fileName,
          headerStyle: { backgroundColor: Colors.surface },
          headerTintColor: Colors.text,
          headerLeft: () => (
            <TouchableOpacity onPress={() => router.back()} style={styles.headerButton} testID="back-button">
              <ChevronLeft size={24} color={Colors.text} />
            </TouchableOpacity>
          ),
        }}
      />

      <View style={styles.viewerArea}>
        {renderViewer()}
      </View>

      {isLoading && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color={Colors.accent} />
          <Text style={styles.loadingText}>PDFを読み込み中...</Text>
        </View>
      )}

      {!isFullscreen && !isLoading && pdfInfo && (
        <Animated.View style={[styles.toolbar, { opacity: toolbarOpacity, paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.toolbarInner}>
            <View style={styles.toolbarRow}>
              <TouchableOpacity
                style={[styles.pageBtn, !hasPrev && styles.pageBtnDisabled]}
                onPress={goToPrevPage}
                disabled={!hasPrev}
                testID="prev-page-button"
              >
                <ChevronLeft size={20} color={hasPrev ? Colors.text : Colors.textDim} strokeWidth={2} />
              </TouchableOpacity>

              <TouchableOpacity style={styles.toolBtn} onPress={zoomOut} testID="zoom-out-button">
                <ZoomOut size={20} color={Colors.text} strokeWidth={2} />
              </TouchableOpacity>

              <View style={styles.scaleDisplay}>
                <Text style={styles.scaleText}>{scalePercent}</Text>
                <Text style={styles.scaleLabel}>実寸比</Text>
              </View>

              <TouchableOpacity style={styles.toolBtn} onPress={zoomIn} testID="zoom-in-button">
                <ZoomIn size={20} color={Colors.text} strokeWidth={2} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.pageBtn, !hasNext && styles.pageBtnDisabled]}
                onPress={goToNextPage}
                disabled={!hasNext}
                testID="next-page-button"
              >
                <ChevronRight size={20} color={hasNext ? Colors.text : Colors.textDim} strokeWidth={2} />
              </TouchableOpacity>
            </View>

            {totalPages > 0 && (
              <Text style={styles.pageInfo}>{currentPage} / {totalPages}</Text>
            )}

            <View style={styles.toolbarDivider} />

            <View style={styles.toolbarRow}>
              <TouchableOpacity
                style={[styles.actionBtn, isAtActualSize && styles.actionBtnActive]}
                onPress={setActualSize}
                testID="actual-size-button"
              >
                <Ruler size={18} color={isAtActualSize ? Colors.background : Colors.amber} strokeWidth={2} />
                <Text style={[styles.actionBtnText, { color: isAtActualSize ? Colors.background : Colors.amber }]}>
                  実寸
                </Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.actionBtn} onPress={fitWidth} testID="fit-width-button">
                <Columns size={18} color={Colors.accent} strokeWidth={2} />
                <Text style={[styles.actionBtnText, { color: Colors.accent }]}>幅合わせ</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.actionBtn, isFullscreen && styles.fullscreenBtnActive]}
                onPress={toggleFullscreen}
                testID="fullscreen-button"
              >
                <Maximize2 size={18} color={Colors.text} strokeWidth={2} />
                <Text style={styles.actionBtnText}>全画面</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Animated.View>
      )}

      {isFullscreen && !isLoading && pdfInfo && (
        <View style={[styles.fullscreenBar, { bottom: insets.bottom + 12 }]}>
          <TouchableOpacity
            style={[styles.fsPageBtn, !hasPrev && styles.fsBtnDisabled]}
            onPress={goToPrevPage}
            disabled={!hasPrev}
            testID="fs-prev-page-button"
          >
            <ChevronLeft size={18} color={hasPrev ? Colors.text : Colors.textDim} strokeWidth={2} />
          </TouchableOpacity>

          <Text style={styles.fsPageText}>{currentPage} / {totalPages}</Text>

          <TouchableOpacity
            style={[styles.fsPageBtn, !hasNext && styles.fsBtnDisabled]}
            onPress={goToNextPage}
            disabled={!hasNext}
            testID="fs-next-page-button"
          >
            <ChevronRight size={18} color={hasNext ? Colors.text : Colors.textDim} strokeWidth={2} />
          </TouchableOpacity>

          <View style={styles.fsDivider} />

          <TouchableOpacity
            style={styles.fsExitBtn}
            onPress={toggleFullscreen}
            testID="fs-exit-button"
          >
            <Minimize2 size={16} color={Colors.text} strokeWidth={2} />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  centerContainer: { flex: 1, backgroundColor: Colors.background, alignItems: "center" as const, justifyContent: "center" as const, padding: 24 },
  headerButton: { padding: 4, marginLeft: Platform.OS === "ios" ? 0 : 4 },
  viewerArea: { flex: 1 },
  webViewContainer: { flex: 1, backgroundColor: Colors.background },
  webView: { flex: 1, backgroundColor: Colors.background },
  loadingOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: Colors.background, alignItems: "center" as const, justifyContent: "center" as const, gap: 16 },
  loadingText: { fontSize: 15, color: Colors.textSecondary, fontWeight: "500" as const },
  errorText: { fontSize: 16, color: Colors.danger, textAlign: "center" as const, marginBottom: 20 },
  retryButton: { backgroundColor: Colors.surface, paddingHorizontal: 28, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: Colors.border },
  retryButtonText: { fontSize: 15, color: Colors.accent, fontWeight: "600" as const },
  toolbar: { position: "absolute" as const, bottom: 0, left: 0, right: 0, paddingHorizontal: 16, paddingTop: 12 },
  toolbarInner: {
    backgroundColor: Colors.surface + "F0",
    borderRadius: 20,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Platform.select({
      ios: { shadowColor: "#000", shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.25, shadowRadius: 12 },
      android: { elevation: 12 },
      default: {},
    }),
  },
  toolbarRow: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "center" as const, gap: 8 },
  toolbarDivider: { height: 1, backgroundColor: Colors.border, marginVertical: 10, marginHorizontal: 8 },
  toolBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.surfaceHover, alignItems: "center" as const, justifyContent: "center" as const },
  pageBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.surfaceHover, alignItems: "center" as const, justifyContent: "center" as const },
  pageBtnDisabled: { opacity: 0.4 },
  scaleDisplay: { alignItems: "center" as const, minWidth: 72, paddingHorizontal: 8 },
  scaleText: { fontSize: 20, fontWeight: "700" as const, color: Colors.text, fontVariant: ["tabular-nums" as const] },
  scaleLabel: { fontSize: 10, color: Colors.textDim, fontWeight: "500" as const, marginTop: 1 },
  pageInfo: { fontSize: 13, color: Colors.textSecondary, textAlign: "center" as const, marginTop: 6, fontWeight: "600" as const, fontVariant: ["tabular-nums" as const] },
  actionBtn: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "center" as const, gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, backgroundColor: Colors.surfaceHover, flex: 1 },
  actionBtnActive: { backgroundColor: Colors.amber },
  actionBtnText: { fontSize: 13, fontWeight: "600" as const, color: Colors.text },
  fullscreenBtnActive: { backgroundColor: Colors.surfaceLight },
  fullscreenBar: {
    position: "absolute" as const,
    left: 16,
    right: 16,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: Colors.surface + "DD",
    borderRadius: 14,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 4,
  },
  fsPageBtn: { width: 36, height: 36, borderRadius: 10, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: Colors.surfaceHover },
  fsBtnDisabled: { opacity: 0.35 },
  fsPageText: { fontSize: 14, fontWeight: "600" as const, color: Colors.text, minWidth: 56, textAlign: "center" as const, fontVariant: ["tabular-nums" as const] },
  fsDivider: { width: 1, height: 24, backgroundColor: Colors.border, marginHorizontal: 4 },
  fsExitBtn: { width: 36, height: 36, borderRadius: 10, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: Colors.surfaceHover },
});
