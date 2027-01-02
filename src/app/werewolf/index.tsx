import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { WerewolfModeScreen } from "@/features/werewolf/WerewolfModeScreen";
import { werewolfStyles } from "@/features/werewolf/werewolfStyles.data";

export default function WerewolfRouteScreen() {
  const router = useRouter();

  const handleExitToHome = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace("/");
  };

  return (
    <SafeAreaView style={werewolfStyles.safeArea}>
      <WerewolfModeScreen onExitToHome={handleExitToHome} />
    </SafeAreaView>
  );
}
