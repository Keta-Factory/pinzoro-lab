import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useAuth } from "@/features/auth/AuthContext";
import { type FriendItem, supabaseFriendRepository } from "@/infrastructure/db/friendRepository";

interface FriendsPanelProps {
  readonly onBack: () => void;
  readonly onOpenProfile: () => void;
}

export function FriendsPanel({ onBack, onOpenProfile }: FriendsPanelProps) {
  const { configured, supportsDataApi, user } = useAuth();
  const dataEnabled = configured && supportsDataApi;
  const [items, setItems] = useState<FriendItem[]>([]);
  const [codeInput, setCodeInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!dataEnabled || !user) return;
    try {
      const list = await supabaseFriendRepository.listFriends(user.id);
      setItems(list);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "フレンド一覧の取得に失敗しました");
    }
  }, [dataEnabled, user]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSend = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await supabaseFriendRepository.sendRequestByCode(codeInput);
      setCodeInput("");
      setMessage("フレンド申請を送りました！");
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "申請に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async (friendshipId: string) => {
    setBusy(true);
    setError(null);
    try {
      await supabaseFriendRepository.acceptRequest(friendshipId);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "承認に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (friendshipId: string) => {
    setBusy(true);
    setError(null);
    try {
      await supabaseFriendRepository.removeFriendship(friendshipId);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "削除に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  const incoming = items.filter((item) => item.direction === "incoming");
  const outgoing = items.filter((item) => item.direction === "outgoing");
  const accepted = items.filter((item) => item.direction === "accepted");

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.headerRow}>
        <Pressable onPress={onBack} style={styles.backButton}>
          <Text style={styles.backText}>← 戻る</Text>
        </Pressable>
        <Text style={styles.heading}>フレンド</Text>
      </View>

      {!dataEnabled || !user ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>ログインが必要です</Text>
          <Text style={styles.bodyText}>
            フレンド申請・一覧機能を使うには Google アカウントでログインしてください。
          </Text>
          <Pressable style={styles.primaryButton} onPress={onOpenProfile}>
            <Text style={styles.primaryText}>アカウント設定を開く</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.card}>
            <Text style={styles.label}>あなたのフレンドコード</Text>
            <Text style={styles.myCode}>{user.friendCode}</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>コードでフレンド申請</Text>
            <View style={styles.inputRow}>
              <TextInput
                value={codeInput}
                onChangeText={(text) => setCodeInput(text.toUpperCase())}
                autoCapitalize="characters"
                maxLength={12}
                placeholder="フレンドコードを入力"
                placeholderTextColor="#6B7280"
                style={styles.input}
              />
              <Pressable
                disabled={busy || codeInput.trim().length < 4}
                onPress={handleSend}
                style={[
                  styles.sendButton,
                  (busy || codeInput.trim().length < 4) && styles.disabled,
                ]}
              >
                <Text style={styles.sendText}>申請</Text>
              </Pressable>
            </View>
            {message && <Text style={styles.successText}>{message}</Text>}
          </View>

          {incoming.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>届いた申請（{incoming.length}）</Text>
              {incoming.map((item) => (
                <View key={item.friendshipId} style={styles.row}>
                  <Text style={styles.name}>{item.displayName}</Text>
                  <View style={styles.rowActions}>
                    <Pressable
                      disabled={busy}
                      style={styles.acceptButton}
                      onPress={() => void handleAccept(item.friendshipId)}
                    >
                      <Text style={styles.acceptText}>承認</Text>
                    </Pressable>
                    <Pressable
                      disabled={busy}
                      style={styles.removeButton}
                      onPress={() => void handleRemove(item.friendshipId)}
                    >
                      <Text style={styles.removeText}>拒否</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}

          <View style={styles.card}>
            <Text style={styles.cardTitle}>フレンド一覧（{accepted.length}）</Text>
            {accepted.length === 0 ? (
              <Text style={styles.emptyText}>まだフレンドがいません。</Text>
            ) : (
              accepted.map((item) => (
                <View key={item.friendshipId} style={styles.row}>
                  <View>
                    <Text style={styles.name}>{item.displayName}</Text>
                    <Text style={styles.codeMeta}>{item.friendCode}</Text>
                  </View>
                  <Pressable
                    disabled={busy}
                    style={styles.removeButton}
                    onPress={() => void handleRemove(item.friendshipId)}
                  >
                    <Text style={styles.removeText}>解除</Text>
                  </Pressable>
                </View>
              ))
            )}
          </View>

          {outgoing.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>承認待ちの申請（{outgoing.length}）</Text>
              {outgoing.map((item) => (
                <View key={item.friendshipId} style={styles.row}>
                  <Text style={styles.name}>{item.displayName}</Text>
                  <Pressable
                    disabled={busy}
                    style={styles.removeButton}
                    onPress={() => void handleRemove(item.friendshipId)}
                  >
                    <Text style={styles.removeText}>取消</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </>
      )}

      {error && <Text style={styles.errorText}>{error}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 20,
    gap: 14,
    paddingBottom: 40,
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
    padding: 16,
    gap: 10,
  },
  cardTitle: {
    color: "#F9FAFB",
    fontSize: 15,
    fontWeight: "800",
  },
  label: {
    color: "#9CA3AF",
    fontSize: 12,
    fontWeight: "700",
  },
  myCode: {
    color: "#FACC15",
    fontSize: 24,
    fontWeight: "900",
    letterSpacing: 3,
  },
  bodyText: {
    color: "#D1D5DB",
    fontSize: 13,
    lineHeight: 20,
  },
  inputRow: {
    flexDirection: "row",
    gap: 8,
  },
  input: {
    flex: 1,
    backgroundColor: "#14141F",
    color: "#F9FAFB",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2E2E42",
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 15,
    letterSpacing: 1,
  },
  sendButton: {
    backgroundColor: "#D4AF37",
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  sendText: {
    color: "#111827",
    fontSize: 14,
    fontWeight: "800",
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 4,
  },
  rowActions: {
    flexDirection: "row",
    gap: 8,
  },
  name: {
    color: "#F9FAFB",
    fontSize: 15,
    fontWeight: "700",
  },
  codeMeta: {
    color: "#9CA3AF",
    fontSize: 11,
  },
  acceptButton: {
    backgroundColor: "#15803D",
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  acceptText: {
    color: "#F9FAFB",
    fontSize: 12,
    fontWeight: "800",
  },
  removeButton: {
    backgroundColor: "#2E2E42",
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  removeText: {
    color: "#F87171",
    fontSize: 12,
    fontWeight: "700",
  },
  emptyText: {
    color: "#9CA3AF",
    fontSize: 13,
  },
  primaryButton: {
    backgroundColor: "#D4AF37",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  primaryText: {
    color: "#111827",
    fontSize: 14,
    fontWeight: "800",
  },
  successText: {
    color: "#34D399",
    fontSize: 12,
    fontWeight: "700",
  },
  errorText: {
    color: "#F87171",
    fontSize: 13,
  },
  disabled: {
    opacity: 0.5,
  },
});
