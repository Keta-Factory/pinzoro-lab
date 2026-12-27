import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useAuth } from "@/features/auth/AuthContext";

interface ProfilePanelProps {
  readonly onBack: () => void;
}

export function ProfilePanel({ onBack }: ProfilePanelProps) {
  const {
    configured,
    loading,
    user,
    error,
    canUpdateDisplayName,
    signInWithGoogle,
    updateDisplayName,
    signOut,
  } = useAuth();
  const [nameDraft, setNameDraft] = useState(user?.displayName ?? "");
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setNameDraft(user?.displayName ?? "");
  }, [user?.displayName]);

  const handleSaveName = async () => {
    setSavedNotice(false);
    const ok = await updateDisplayName(nameDraft);
    if (ok) setSavedNotice(true);
  };

  const renderDisplayNameSection = (displayName: string) => {
    if (!canUpdateDisplayName) {
      return <Text style={styles.bodyText}>{displayName}</Text>;
    }
    return (
      <>
        <TextInput
          value={nameDraft}
          onChangeText={(text) => {
            setSavedNotice(false);
            setNameDraft(text);
          }}
          placeholder="表示名"
          placeholderTextColor="#6B7280"
          style={styles.input}
        />

        <Pressable
          disabled={loading}
          onPress={handleSaveName}
          style={[styles.primaryButton, loading && styles.disabled]}
        >
          <Text style={styles.primaryText}>{loading ? "更新中..." : "表示名を保存"}</Text>
        </Pressable>

        {savedNotice && !error && <Text style={styles.savedText}>保存しました</Text>}
      </>
    );
  };

  const renderAccountCard = () => {
    if (!configured) {
      return (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Supabase 未設定</Text>
          <Text style={styles.bodyText}>
            オンライン対戦・アカウント機能を使うには、docs/supabase-setup.md の手順で .env に
            EXPO_PUBLIC_SUPABASE_URL と EXPO_PUBLIC_SUPABASE_ANON_KEY を設定してください。
          </Text>
          <Text style={styles.subText}>※1台回しモードは未設定のままオフラインで遊べます</Text>
        </View>
      );
    }

    if (user) {
      return (
        <View style={styles.card}>
          <Text style={styles.label}>フレンドコード</Text>
          <Text style={styles.friendCode}>{user.friendCode}</Text>

          <Text style={styles.label}>表示名</Text>
          {renderDisplayNameSection(user.displayName)}

          <Pressable
            disabled={loading}
            onPress={signOut}
            style={[styles.signOutButton, loading && styles.disabled]}
          >
            <Text style={styles.signOutText}>ログアウト</Text>
          </Pressable>
        </View>
      );
    }

    return (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Googleアカウントでログイン</Text>
        <Text style={styles.bodyText}>
          ログインするとフレンドコードが発行され、オンラインルーム対戦や戦績履歴の保存が使えます。
        </Text>
        <Pressable
          disabled={loading}
          onPress={signInWithGoogle}
          style={[styles.primaryButton, loading && styles.disabled]}
        >
          <Text style={styles.primaryText}>{loading ? "処理中..." : "Googleでログイン"}</Text>
        </Pressable>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Pressable onPress={onBack} style={styles.backButton}>
          <Text style={styles.backText}>← 戻る</Text>
        </Pressable>
        <Text style={styles.heading}>アカウント設定</Text>
      </View>

      {renderAccountCard()}

      {error && <Text style={styles.errorText}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 20,
    gap: 18,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  backButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: "#1E1E2E",
  },
  backText: {
    color: "#D1D5DB",
    fontSize: 13,
    fontWeight: "600",
  },
  heading: {
    color: "#F9FAFB",
    fontSize: 20,
    fontWeight: "800",
  },
  card: {
    backgroundColor: "#1E1E2E",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#2E2E42",
    padding: 18,
    gap: 12,
  },
  cardTitle: {
    color: "#F9FAFB",
    fontSize: 17,
    fontWeight: "800",
  },
  bodyText: {
    color: "#D1D5DB",
    fontSize: 13,
    lineHeight: 20,
  },
  subText: {
    color: "#9CA3AF",
    fontSize: 12,
  },
  label: {
    color: "#9CA3AF",
    fontSize: 12,
    fontWeight: "700",
  },
  friendCode: {
    color: "#FACC15",
    fontSize: 24,
    fontWeight: "900",
    letterSpacing: 3,
  },
  input: {
    backgroundColor: "#14141F",
    color: "#F9FAFB",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2E2E42",
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  primaryButton: {
    backgroundColor: "#D4AF37",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  primaryText: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "800",
  },
  signOutButton: {
    backgroundColor: "#2E2E42",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 4,
  },
  signOutText: {
    color: "#F87171",
    fontSize: 14,
    fontWeight: "700",
  },
  savedText: {
    color: "#34D399",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  errorText: {
    color: "#F87171",
    fontSize: 13,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.55,
  },
});
