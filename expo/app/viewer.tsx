import React, { useState, useRef, useCallback, useEffect, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
  Platform,
  ActivityIndicator,
  PixelRatio,
  Dimensions,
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
  Sun,
  Moon,
  Grid3x3,
  Palette,
} from "lucide-react-native";
import { Colors } from "@/constants/colors";
import { getPDFViewerHTML, BackgroundMode } from "@/utils/pdf-html";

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

function getDevicePPI(): number {
  const pixelRatio = PixelRatio.get();
  const screen = Dimensions.get('screen');
  const physW = screen.width * pixelRatio;
  const physH = screen.height * pixelRatio;
  const diagPixels = Math.sqrt(physW * physW + physH * physH);
  const minDim = Math.min(screen.width, screen.height);

  if (Platform.OS === "ios") {
    const isTablet = minDim > 600;

    if (isTablet) {
      const ppi = (minDim < 770 && pixelRatio === 2) ? 326 : 264;
      console.log('[DevicePPI] iPad pixelRatio:', pixelRatio, 'ppi:', ppi, 'screen:', screen.width, 'x', screen.height);
      return ppi;
    }

    let ppi: number;
    if (pixelRatio >= 3) {
      ppi = diagPixels < 2600 ? 476 : 460;
    } else if (pixelRatio >= 2) {
      ppi = 326;
    } else {
      ppi = 163;
    }
    console.log('[DevicePPI] iPhone pixelRatio:', pixelRatio, 'ppi:', ppi, 'diagPixels:', diagPixels, 'screen:', screen.width, 'x', screen.height);
    return ppi;
  }

  if (Platform.OS === "android") {
    const isTablet = minDim > 600;
    let estimatedDiagInches: number;

    if (isTablet) {
      if (diagPixels < 1500) estimatedDiagInches = 7.0;
      else if (diagPixels < 2000) estimatedDiagInches = 8.0;
      else if (diagPixels < 2500) estimatedDiagInches = 10.0;
      else if (diagPixels < 3000) estimatedDiagInches = 10.5;
      else if (diagPixels < 3500) estimatedDiagInches = 11.0;
      else estimatedDiagInches = 12.0;
    } else {
      if (diagPixels < 1800) estimatedDiagInches = 4.7;
      else if (diagPixels < 2200) estimatedDiagInches = 5.5;
      else if (diagPixels < 2600) estimatedDiagInches = 6.1;
      else if (diagPixels < 3200) estimatedDiagInches = 6.5;
      else if (diagPixels < 3800) estimatedDiagInches = 6.8;
      else estimatedDiagInches = 7.2;
    }

    const estimatedPPI = diagPixels / estimatedDiagInches;
    console.log('[DevicePPI] Android isTablet:', isTablet, 'pixelRatio:', pixelRatio, 'estimatedPPI:', estimatedPPI, 'estimatedDiagInches:', estimatedDiagInches, 'diagPixels:', diagPixels, 'screen:', screen.width, 'x', screen.height);
    return estimatedPPI;
  }

  return 96;
}

function getFallbackActualSizeScale(): number {
  if (Platform.OS === "web") return 96 / 72;
  const ppi = getDevicePPI();
  const dpr = PixelRatio.get();
  const scale = ppi / dpr / 72;
  console.log('[ActualSize] fallback scale:', scale, 'ppi:', ppi, 'dpr:', dpr);
  return scale;
}

const BG_MODES: { mode: BackgroundMode; label: string; icon: typeof Sun }[] = [
  { mode: "white", label: "白", icon: Sun },
  { mode: "black", label: "黒", icon: Moon },
  { mode: "transparent", label: "透過", icon: Grid3x3 },
];

export default function PDFActualViewerScreen() {
  const params = useLocalSearchParams<{ uri: string; name: string }>();
  const insets = useSafeAreaInsets();

  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pdfInfo, setPdfInfo] = useState<PDFInfo | null>(null);
  const [currentScale, setCurrentScale] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [bgMode, setBgMode] = useState<BackgroundMode>("white");
  const [cmykEnabled, setCmykEnabled] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);

  const webViewRef = useRef<WebView>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const base64Ref = useRef<string>("");
  const viewerReadyRef = useRef<boolean>(false);
  const toolbarOpacity = useRef(new Animated.Value(1)).current;
  const settingsSlide = useRef(new Animated.Value(0)).current;

  const htmlContent = useMemo(() => getPDFViewerHTML(Colors.background), []);
  const [actualSizeScale, setActualSizeScale] = useState<number>(() => getFallbackActualSizeScale());
  const webViewDPR = useRef<number>(PixelRatio.get());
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
          if (data.devicePixelRatio) {
            const dpr = data.devicePixelRatio as number;
            webViewDPR.current = dpr;
            console.log('[PDFViewer] WebView DPR:', dpr, 'Native DPR:', PixelRatio.get());
            if (Math.abs(dpr - PixelRatio.get()) > 0.01) {
              const ppi = getDevicePPI();
              const correctedScale = ppi / dpr / 72;
              console.log('[PDFViewer] DPR mismatch! Correcting actualSizeScale to:', correctedScale);
              setActualSizeScale(correctedScale);
            }
          }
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
        case "actualSizeApplied": {
          const appliedScale = data.scale as number;
          const webDpr = data.dpr as number;
          const webPpi = data.ppi as number;
          console.log('[PDFViewer] actualSizeApplied: scale=', appliedScale, 'dpr=', webDpr, 'ppi=', webPpi);
          setCurrentScale(appliedScale);
          setActualSizeScale(appliedScale);
          break;
        }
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
    const ppi = getDevicePPI();
    console.log("[PDFViewer] Setting actual size via WebView, PPI:", ppi);
    sendToViewer({ type: "setActualSize", ppi });
  }, [sendToViewer]);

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

  const handleBgChange = useCallback(
    (mode: BackgroundMode) => {
      console.log("[PDFViewer] Background mode:", mode);
      setBgMode(mode);
      sendToViewer({ type: "setBackground", mode });
    },
    [sendToViewer]
  );

  const handleCmykToggle = useCallback(() => {
    const next = !cmykEnabled;
    console.log("[PDFViewer] CMYK mode:", next);
    setCmykEnabled(next);
    sendToViewer({ type: "setCMYK", enabled: next });
  }, [cmykEnabled, sendToViewer]);

  const toggleSettings = useCallback(() => {
    const next = !showSettings;
    setShowSettings(next);
    Animated.spring(settingsSlide, {
      toValue: next ? 1 : 0,
      useNativeDriver: true,
      friction: 8,
      tension: 100,
    }).start();
  }, [showSettings, settingsSlide]);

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
        setShowSettings(false);
        settingsSlide.setValue(0);
        Animated.timing(toolbarOpacity, { toValue: 0, duration: 300, useNativeDriver: true }).start();
      } else {
        Animated.timing(toolbarOpacity, { toValue: 1, duration: 200, useNativeDriver: true }).start();
      }
      return next;
    });
  }, [toolbarOpacity, settingsSlide]);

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

  const settingsTranslateY = settingsSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [200, 0],
  });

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
        <>
          {showSettings && (
            <Animated.View
              style={[
                styles.settingsPanel,
                {
                  transform: [{ translateY: settingsTranslateY }],
                  bottom: insets.bottom + 190,
                },
              ]}
            >
              <Text style={styles.settingsTitle}>表示設定</Text>

              <View style={styles.settingsSection}>
                <Text style={styles.settingsSectionLabel}>背景モード</Text>
                <View style={styles.bgModeRow}>
                  {BG_MODES.map((item) => {
                    const active = bgMode === item.mode;
                    return (
                      <TouchableOpacity
                        key={item.mode}
                        style={[styles.bgModeBtn, active && styles.bgModeBtnActive]}
                        onPress={() => handleBgChange(item.mode)}
                        testID={`bg-mode-${item.mode}`}
                      >
                        <item.icon
                          size={16}
                          color={active ? Colors.background : Colors.textSecondary}
                          strokeWidth={2}
                        />
                        <Text
                          style={[
                            styles.bgModeBtnText,
                            active && styles.bgModeBtnTextActive,
                          ]}
                        >
                          {item.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={styles.settingsDivider} />

              <View style={styles.settingsSection}>
                <Text style={styles.settingsSectionLabel}>カラーモード</Text>
                <TouchableOpacity
                  style={[styles.cmykToggle, cmykEnabled && styles.cmykToggleActive]}
                  onPress={handleCmykToggle}
                  testID="cmyk-toggle"
                >
                  <Palette
                    size={18}
                    color={cmykEnabled ? Colors.background : "#E06C75"}
                    strokeWidth={2}
                  />
                  <View style={styles.cmykTextContainer}>
                    <Text style={[styles.cmykLabel, cmykEnabled && styles.cmykLabelActive]}>
                      CMYK シミュレーション
                    </Text>
                    <Text style={[styles.cmykDesc, cmykEnabled && styles.cmykDescActive]}>
                      Japan Color 2001 Coated
                    </Text>
                  </View>
                  <View style={[styles.cmykIndicator, cmykEnabled && styles.cmykIndicatorActive]}>
                    <Text style={[styles.cmykIndicatorText, cmykEnabled && styles.cmykIndicatorTextActive]}>
                      {cmykEnabled ? "ON" : "OFF"}
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>
            </Animated.View>
          )}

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
                  style={[styles.actionBtn, showSettings && styles.settingsBtnActive]}
                  onPress={toggleSettings}
                  testID="settings-button"
                >
                  <Palette size={18} color={showSettings ? Colors.background : cmykEnabled ? "#E06C75" : Colors.textSecondary} strokeWidth={2} />
                  <Text style={[styles.actionBtnText, { color: showSettings ? Colors.background : Colors.text }]}>
                    設定
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.actionBtn, isFullscreen && styles.fullscreenBtnActive]}
                  onPress={toggleFullscreen}
                  testID="fullscreen-button"
                >
                  <Maximize2 size={18} color={Colors.text} strokeWidth={2} />
                </TouchableOpacity>
              </View>

              {(cmykEnabled || bgMode !== "white") && (
                <View style={styles.activeModesRow}>
                  {bgMode !== "white" && (
                    <View style={styles.activeModeTag}>
                      <Text style={styles.activeModeTagText}>
                        背景: {bgMode === "black" ? "黒" : "透過"}
                      </Text>
                    </View>
                  )}
                  {cmykEnabled && (
                    <View style={[styles.activeModeTag, styles.cmykTag]}>
                      <Text style={styles.activeModeTagText}>CMYK</Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          </Animated.View>
        </>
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

  settingsPanel: {
    position: "absolute" as const,
    left: 16,
    right: 16,
    backgroundColor: Colors.surface + "F8",
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: Colors.border,
    zIndex: 10,
    ...Platform.select({
      ios: { shadowColor: "#000", shadowOffset: { width: 0, height: -2 }, shadowOpacity: 0.3, shadowRadius: 10 },
      android: { elevation: 14 },
      default: {},
    }),
  },
  settingsTitle: {
    fontSize: 15,
    fontWeight: "700" as const,
    color: Colors.text,
    marginBottom: 14,
  },
  settingsSection: {
    gap: 8,
  },
  settingsSectionLabel: {
    fontSize: 12,
    fontWeight: "600" as const,
    color: Colors.textSecondary,
    textTransform: "uppercase" as const,
    letterSpacing: 0.5,
  },
  settingsDivider: {
    height: 1,
    backgroundColor: Colors.border,
    marginVertical: 12,
  },
  bgModeRow: {
    flexDirection: "row" as const,
    gap: 8,
  },
  bgModeBtn: {
    flex: 1,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: Colors.surfaceHover,
    borderWidth: 1,
    borderColor: Colors.borderLight,
  },
  bgModeBtnActive: {
    backgroundColor: Colors.text,
    borderColor: Colors.text,
  },
  bgModeBtnText: {
    fontSize: 13,
    fontWeight: "600" as const,
    color: Colors.textSecondary,
  },
  bgModeBtnTextActive: {
    color: Colors.background,
  },
  cmykToggle: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: Colors.surfaceHover,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    gap: 12,
  },
  cmykToggleActive: {
    backgroundColor: "#E06C75",
    borderColor: "#E06C75",
  },
  cmykTextContainer: {
    flex: 1,
  },
  cmykLabel: {
    fontSize: 14,
    fontWeight: "600" as const,
    color: Colors.text,
  },
  cmykLabelActive: {
    color: Colors.background,
  },
  cmykDesc: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 1,
  },
  cmykDescActive: {
    color: "rgba(0,0,0,0.5)",
  },
  cmykIndicator: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: Colors.surface,
  },
  cmykIndicatorActive: {
    backgroundColor: "rgba(0,0,0,0.2)",
  },
  cmykIndicatorText: {
    fontSize: 11,
    fontWeight: "700" as const,
    color: Colors.textDim,
  },
  cmykIndicatorTextActive: {
    color: Colors.white,
  },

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
  actionBtn: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "center" as const, gap: 5, paddingHorizontal: 10, paddingVertical: 10, borderRadius: 10, backgroundColor: Colors.surfaceHover, flex: 1 },
  actionBtnActive: { backgroundColor: Colors.amber },
  actionBtnText: { fontSize: 12, fontWeight: "600" as const, color: Colors.text },
  settingsBtnActive: { backgroundColor: Colors.accent },
  fullscreenBtnActive: { backgroundColor: Colors.surfaceLight },

  activeModesRow: {
    flexDirection: "row" as const,
    justifyContent: "center" as const,
    gap: 6,
    marginTop: 8,
  },
  activeModeTag: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: Colors.surfaceHover,
  },
  cmykTag: {
    backgroundColor: "#E06C75" + "30",
  },
  activeModeTagText: {
    fontSize: 11,
    fontWeight: "600" as const,
    color: Colors.textSecondary,
  },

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
