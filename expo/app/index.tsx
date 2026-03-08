import React, { useCallback, useRef, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
  Platform,
  Alert,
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

  const handlePressIn = useCallback(() => {
    Animated.spring(buttonScale, {
      toValue: 0.96,
      useNativeDriver: true,
    }).start();
  }, [buttonScale]);

  const handlePressOut = useCallback(() => {
    Animated.spring(buttonScale, {
      toValue: 1,
      friction: 3,
      tension: 120,
      useNativeDriver: true,
    }).start();
  }, [buttonScale]);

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
    ],
    []
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.headerSection}>
        <View style={styles.iconContainer}>
          <FileText size={40} color={Colors.accent} strokeWidth={1.5} />
        </View>
        <Text style={styles.title}>PDF Actual Viewer</Text>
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

      <View style={[styles.bottomSection, { paddingBottom: insets.bottom + 24 }]}>
        <TouchableOpacity
          activeOpacity={1}
          onPress={pickPDF}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          testID="select-pdf-button"
        >
          <Animated.View
            style={[styles.selectButton, { transform: [{ scale: buttonScale }] }]}
          >
            <FileText size={22} color={Colors.white} strokeWidth={2} />
            <Text style={styles.selectButtonText}>PDFファイルを選択</Text>
            <ChevronRight size={20} color={Colors.white} strokeWidth={2} />
          </Animated.View>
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
  headerSection: {
    alignItems: "center" as const,
    paddingTop: 48,
    paddingBottom: 32,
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
    gap: 12,
  },
  featureRow: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.borderLight,
  },
  featureIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    marginRight: 14,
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
    flex: 1,
    justifyContent: "flex-end" as const,
    paddingHorizontal: 24,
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
    marginTop: 14,
  },
});
