import { Alert } from "react-native";

let isFinishConfirmOpen = false;

function openFinishConfirmAlert(title: string, message: string, onConfirm: () => void): void {
  if (isFinishConfirmOpen) {
    return;
  }
  isFinishConfirmOpen = true;
  Alert.alert(
    title,
    message,
    [
      {
        text: "キャンセル",
        style: "cancel",
        onPress: () => {
          isFinishConfirmOpen = false;
        },
      },
      {
        text: "終了する",
        style: "destructive",
        onPress: () => {
          try {
            onConfirm();
          } finally {
            isFinishConfirmOpen = false;
          }
        },
      },
    ],
    {
      cancelable: true,
      onDismiss: () => {
        isFinishConfirmOpen = false;
      },
    },
  );
}

export function confirmFinishSession(onConfirm: () => void): void {
  openFinishConfirmAlert(
    "遊びを終了しますか？",
    "現在のチップ残高で結果を確定して終了します。",
    onConfirm,
  );
}

export function confirmFinishCasualSession(onConfirm: () => void): void {
  openFinishConfirmAlert(
    "お気軽チンチロを終了しますか？",
    "対戦履歴には保存せず、ホームへ戻ります。",
    onConfirm,
  );
}
