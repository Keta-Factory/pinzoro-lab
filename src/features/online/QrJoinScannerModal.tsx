import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useRef } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";

interface QrJoinScannerModalProps {
  readonly visible: boolean;
  readonly onScannedCode: (inviteCode: string) => void;
  readonly onClose: () => void;
}

function extractInviteCodeFromQr(raw: string): string | null {
  const trimmed = raw.trim();
  const schemePrefix = "pinzoro-lab://join/";
  if (trimmed.toLowerCase().startsWith(schemePrefix)) {
    const code = trimmed.slice(schemePrefix.length).trim().toUpperCase();
    return /^[A-Z0-9]{3,12}$/.test(code) ? code : null;
  }
  const upper = trimmed.toUpperCase();
  return /^[A-Z0-9]{3,12}$/.test(upper) ? upper : null;
}

export function QrJoinScannerModal({ visible, onScannedCode, onClose }: QrJoinScannerModalProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const handledRef = useRef(false);

  useEffect(() => {
    if (visible) {
      handledRef.current = false;
    }
  }, [visible]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>招待QRをスキャン</Text>
          <Pressable style={styles.closeButton} onPress={onClose}>
            <Text style={styles.closeText}>閉じる</Text>
          </Pressable>
        </View>

        {!permission?.granted ? (
          <View style={styles.centered}>
            <Text style={styles.bodyText}>
              QRコードを読み取るにはカメラへのアクセス許可が必要です。
            </Text>
            <Pressable style={styles.primaryButton} onPress={() => void requestPermission()}>
              <Text style={styles.primaryText}>カメラを許可する</Text>
            </Pressable>
          </View>
        ) : (
          <CameraView
            style={styles.camera}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={({ data }) => {
              if (handledRef.current) return;
              const code = extractInviteCodeFromQr(data);
              if (!code) return;
              handledRef.current = true;
              onScannedCode(code);
              onClose();
            }}
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#14141F",
  },
  header: {
    paddingTop: 56,
    paddingHorizontal: 20,
    paddingBottom: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#1E1E2E",
  },
  title: {
    color: "#F9FAFB",
    fontSize: 18,
    fontWeight: "800",
  },
  closeButton: {
    backgroundColor: "#2E2E42",
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  closeText: {
    color: "#F9FAFB",
    fontSize: 13,
    fontWeight: "700",
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 16,
  },
  bodyText: {
    color: "#D1D5DB",
    fontSize: 14,
    textAlign: "center",
  },
  primaryButton: {
    backgroundColor: "#D4AF37",
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 24,
  },
  primaryText: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "800",
  },
  camera: {
    flex: 1,
  },
});
