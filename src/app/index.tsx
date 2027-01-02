import { useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChipStackView } from "@/components/ChipStackView";
import { CasinoHeroBanner } from "@/components/casino/CasinoHeroBanner";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { useAuth } from "@/features/auth/AuthContext";
import { useLocalSession } from "@/features/session/LocalSessionContext";

export default function HomeScreen() {
  const router = useRouter();
  const { state } = useLocalSession();
  const { user } = useAuth();

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.topHeader}>
          <View style={styles.brandChip}>
            <Text style={styles.brandChipText}>PRIVATE SALON</Text>
          </View>
          <Pressable style={styles.accountPill} onPress={() => router.push("/profile")}>
            <Text numberOfLines={1} style={styles.accountPillText}>
              {user ? user.displayName : "ログイン / 設定"}
            </Text>
          </Pressable>
        </View>

        <View style={styles.container}>
          <CasinoHeroBanner />

          <View style={styles.heroCopy}>
            <Text style={styles.eyebrow}>VIP TABLE GAMES</Text>
            <Text style={styles.title}>Pinzoro Lab</Text>
            <Text style={styles.subtitle}>チンチロ × ブラックジャック</Text>
          </View>

          <View style={styles.previewCard}>
            <View style={styles.previewHeader}>
              <Text style={styles.previewLabel}>デフォルト持ちチップ</Text>
              <Text style={styles.previewBadge}>TITANIUM CHIPS</Text>
            </View>
            <ChipStackView amount={state.config.initialChips} />
          </View>

          <View style={styles.actions}>
            <Pressable
              style={({ pressed }) => [styles.primaryButton, pressed && styles.buttonPressed]}
              onPress={() => router.push("/local/setup")}
            >
              <Text style={styles.primaryButtonText}>1台回しテーブルを開く</Text>
              <Text style={styles.primaryButtonSub}>オフラインOK・BET演出＆ビタ押し対応</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
              onPress={() => router.push("/werewolf")}
            >
              <Text style={styles.secondaryButtonText}>人狼で遊ぶ（対面1台回し）</Text>
              <Text style={styles.secondaryButtonSub}>4〜12人・司会なし・通信なしで即開始</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
              onPress={() => router.push("/online")}
            >
              <Text style={styles.secondaryButtonText}>オンラインルームで遊ぶ</Text>
              <Text style={styles.secondaryButtonSub}>招待コード参加・リアルタイム同期</Text>
            </Pressable>

            <View style={styles.footerRow}>
              <Pressable
                style={({ pressed }) => [styles.ghostButton, pressed && styles.buttonPressed]}
                onPress={() => router.push("/friends")}
              >
                <Text style={styles.ghostButtonText}>フレンド</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.ghostButton, pressed && styles.buttonPressed]}
                onPress={() => router.push("/history")}
              >
                <Text style={styles.ghostButtonText}>対戦履歴</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: CASINO_THEME.lacquerBg,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 28,
  },
  topHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 6,
  },
  brandChip: {
    backgroundColor: CASINO_THEME.wineSurface,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 5,
    paddingHorizontal: 12,
  },
  brandChipText: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 2,
  },
  accountPill: {
    flexShrink: 1,
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  accountPillText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 12,
    fontWeight: "700",
  },
  container: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 10,
    gap: 18,
  },
  heroCopy: {
    alignItems: "center",
    gap: 4,
  },
  eyebrow: {
    color: CASINO_THEME.goldStrong,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 3,
  },
  title: {
    color: CASINO_THEME.ivoryText,
    fontSize: 32,
    fontWeight: "800",
    letterSpacing: 1,
  },
  subtitle: {
    color: CASINO_THEME.mutedText,
    fontSize: 13,
    fontWeight: "600",
  },
  previewCard: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    padding: 16,
    gap: 10,
  },
  previewHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  previewLabel: {
    color: CASINO_THEME.mutedText,
    fontSize: 12,
    fontWeight: "700",
  },
  previewBadge: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.4,
  },
  actions: {
    width: "100%",
    maxWidth: 420,
    gap: 12,
  },
  primaryButton: {
    backgroundColor: CASINO_THEME.goldPrimary,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#FFF1C9",
    paddingVertical: 16,
    paddingHorizontal: 20,
    alignItems: "center",
    gap: 4,
  },
  buttonPressed: {
    opacity: 0.84,
  },
  primaryButtonText: {
    color: CASINO_THEME.inkOnGold,
    fontSize: 18,
    fontWeight: "900",
    letterSpacing: 0.4,
  },
  primaryButtonSub: {
    color: "#4A3110",
    fontSize: 12,
    fontWeight: "700",
  },
  secondaryButton: {
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 14,
    paddingHorizontal: 20,
    alignItems: "center",
    gap: 4,
  },
  secondaryButtonText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 16,
    fontWeight: "800",
  },
  secondaryButtonSub: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
  },
  footerRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 24,
  },
  ghostButton: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    backgroundColor: CASINO_THEME.cardDeepBg,
    alignItems: "center",
  },
  ghostButtonText: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 13,
    fontWeight: "700",
  },
});
