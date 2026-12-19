import { useRouter } from "expo-router";
import { StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { useLocalSession } from "@/features/session/LocalSessionContext";
import { LocalSetupForm } from "@/features/session/LocalSetupForm";

export default function LocalSetupScreen() {
  const router = useRouter();
  const { state, startSession } = useLocalSession();

  return (
    <SafeAreaView style={styles.safeArea}>
      <LocalSetupForm
        defaultConfig={state.config}
        onBack={() => router.back()}
        onStart={(playerNames, config) => {
          startSession(playerNames, config);
          router.replace("/local/play");
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: CASINO_THEME.lacquerBg,
  },
});
