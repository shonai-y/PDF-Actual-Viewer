import React, { useCallback, useRef, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
  Platform,
  Alert,
  ScrollView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import {
  FileText,
  Maximize2,
  Ruler,
  ZoomIn,
  ChevronRight,
  Cloud,
  Palette,
  Moon,
  Shield,
} from "lucide-react-native";
import { Colors } from "@/constants/colors";

interface FeatureItem {
  icon: typeof Ruler;
  title: string;
  desc: string;
  color: string;
}

export default function PDFActualViewerHome() {
  const insets = useSafeAreaInsets();
  const buttonScale = useRef(new Animated.Value(1)).current;
  const boxButtonScale = useRef(new Animated.Value(1)).current;

  const animatePress = useCallback((anim: Animated.Value, toValue: number) => {
    Animated.spring(anim, {
      toValue,
      useNativeDriver: true,
      friction: toValue < 1 ? 5 : 3,
      tension: 120,
    }).start();
  }, []);

  const pickPDF = useCallback(async () => {
    try {
      console.log("[PDFHome] Opening document picker...");
      const result = await DocumentPicker.getDocumentAsync({
        type: "application/pdf",
        copyToCacheDirectory: true,
      });

      if (result.canceled) {
        console.log("[PDFHome] Document picker cancelled");
        return;
      }

      const file = result.assets[0];
      console.log("[PDFHome] File selected:", file.name, file.size);

      router.push({
        pathname: "/viewer",
        params: {
          uri: file.uri,
          name: file.name ?? "document.pdf",
        },
      });
    } catch (error) {
      console.error("[PDFHome] Error picking document:", error);
      Alert.alert("エラー", "PDFファイルの選択中にエラーが発生しました。");
    }
  }, []);

  const openBoxBrowser = useCallback(() => {
    console.log("[PDFHome] Opening Box browser");
    router.push("/box-browser");
  }, []);

  const openHttpBrowser = useCallback(() => {
    console.log("[PDFHome] Opening HTTP browser");
    router.push("/http-browser");
  }, []);

  const features = useMemo<FeatureItem[]>(
    () => [
      {
        icon: Ruler,
        title: "実寸サイズ表示",
        desc: "画面サイズに左右されず実寸プレビュー",
        color: Colors.amber,
      },
      {
        icon: Maximize2,
        title: "全画面モード",
        desc: "UIを非表示にして集中プレビュー",
        color: Colors.accent,
      },
      {
        icon: ZoomIn,
        title: "自由なズーム",
        desc: "拡大・縮小・幅に合わせて表示",
        color: Colors.success,
      },
      {
        icon: Moon,
        title: "背景モード切替",
        desc: "白・黒・透過背景でプレビュー",
        color: "#9B7DFF",
      },
      {
        icon: Palette,
        title: "CMYK シミュレーション",
        desc: "Japan Color 2001 Coated で印刷色を再現",
        color: "#E06C75",
      },
    ],
    []
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerSection}>
          <View style={styles.iconContainer}>
            <FileText size={40} color={Colors.accent} strokeWidth={1.5} />
          </View>
          <Text style={styles.title}>じっすん</Text>
          <Text style={styles.subtitle}>実寸サイズでPDFをプレビュー</Text>
        </View>

        <View style={styles.featuresSection}>
          {features.map((feature, index) => (
            <View key={index} style={styles.featureRow}>
              <View
                style={[
                  styles.featureIcon,
                  { backgroundColor: feature.color + "18" },
                ]}
              >
                <feature.icon size={20} color={feature.color} strokeWidth={2} />
              </View>
              <View style={styles.featureText}>
                <Text style={styles.featureTitle}>{feature.title}</Text>
                <Text style={styles.featureDesc}>{feature.desc}</Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      <View style={[styles.bottomSection, { paddingBottom: insets.bottom + 24 }]}>
        <TouchableOpacity
          activeOpacity={1}
          onPress={openHttpBrowser}
          onPressIn={() => animatePress(boxButtonScale, 0.96)}
          onPressOut={() => animatePress(boxButtonScale, 1)}
          testID="http-browser-button"
        >
          <Animated.View
            style={[styles.httpButton, { transform: [{ scale: boxButtonScale }] }]}
          >
            <Shield size={20} color="#4ECDC4" strokeWidth={2} />
            <Text style={styles.boxButtonText}>認証HTTP共有から開く</Text>
            <ChevronRight size={18} color={Colors.textDim} strokeWidth={2} />
          </Animated.View>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={1}
          onPress={openBoxBrowser}
          onPressIn={() => animatePress(buttonScale, 0.96)}
          onPressOut={() => animatePress(buttonScale, 1)}
          testID="box-browser-button"
        >
          <Animated.View
            style={[styles.boxButton, { transform: [{ scale: buttonScale }] }]}
          >
            <Cloud size={20} color="#0061D5" strokeWidth={2} />
            <Text style={styles.boxButtonText}>Box.com から開く</Text>
            <ChevronRight size={18} color={Colors.textDim} strokeWidth={2} />
          </Animated.View>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={1}
          onPress={pickPDF}
          testID="select-pdf-button"
        >
          <View style={styles.selectButton}>
            <FileText size={22} color={Colors.white} strokeWidth={2} />
            <Text style={styles.selectButtonText}>PDFファイルを選択</Text>
            <ChevronRight size={20} color={Colors.white} strokeWidth={2} />
          </View>
        </TouchableOpacity>

        <Text style={styles.hint}>端末内のPDFファイルを選択してプレビュー</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 16,
  },
  headerSection: {
    alignItems: "center" as const,
    paddingTop: 40,
    paddingBottom: 24,
    paddingHorizontal: 24,
  },
  iconContainer: {
    width: 80,
    height: 80,
    borderRadius: 24,
    backgroundColor: Colors.accentDim + "40",
    alignItems: "center" as const,
    justifyContent: "center" as const,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: Colors.accent + "30",
  },
  title: {
    fontSize: 28,
    fontWeight: "800" as const,
    color: Colors.text,
    letterSpacing: -0.5,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 15,
    color: Colors.textSecondary,
    fontWeight: "400" as const,
  },
  featuresSection: {
    paddingHorizontal: 24,
    gap: 10,
  },
  featureRow: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.borderLight,
  },
  featureIcon: {
    width: 42,
    height: 42,
    borderRadius: 11,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    marginRight: 12,
  },
  featureText: {
    flex: 1,
  },
  featureTitle: {
    fontSize: 15,
    fontWeight: "600" as const,
    color: Colors.text,
    marginBottom: 2,
  },
  featureDesc: {
    fontSize: 13,
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  bottomSection: {
    paddingHorizontal: 24,
    gap: 10,
  },
  httpButton: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 20,
    gap: 10,
    borderWidth: 1,
    borderColor: "#4ECDC4" + "40",
  },
  boxButton: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 20,
    gap: 10,
    borderWidth: 1,
    borderColor: "#0061D5" + "40",
  },
  boxButtonText: {
    fontSize: 16,
    fontWeight: "600" as const,
    color: Colors.text,
    flex: 1,
    textAlign: "center" as const,
  },
  selectButton: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: Colors.accent,
    borderRadius: 16,
    paddingVertical: 18,
    paddingHorizontal: 24,
    gap: 10,
    ...Platform.select({
      ios: {
        shadowColor: Colors.accent,
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.35,
        shadowRadius: 12,
      },
      android: {
        elevation: 8,
      },
      default: {},
    }),
  },
  selectButtonText: {
    fontSize: 17,
    fontWeight: "700" as const,
    color: Colors.white,
    flex: 1,
    textAlign: "center" as const,
  },
  hint: {
    fontSize: 13,
    color: Colors.textDim,
    textAlign: "center" as const,
    marginTop: 4,
  },
});
