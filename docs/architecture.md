# pinzoro-lab（ピンゾロ研究所）アーキテクチャ設計書

仲間内でオフライン（1台回し）でもオンラインでも遊べる、演出重視のパーティ・カジノゲームアプリ。
第1弾は「スロット × チンチロ」から始め、1つの飲み会セッション内でブラックジャック・大富豪・ポーカー等へ自由に行き来できる基盤として設計する。

---

## 1. プロダクト設計のコア方針

- **対象プラットフォーム**：iOS / Android ネイティブアプリ専念（React Native + Expo + TypeScript）。Web版は作らない。
- **セッションとゲームの分離**：
  - `sessions` は「1回の飲み会・集まり（チップとメンバーの器）」。周数や回数は固定せず、ノリで「終了」を押した時点で精算確定する。
  - `session_rounds` に `game_type` を持ち、チップを引き継いだまま複数ゲームを行き来できる。
- **カジノチップ表現**：
  - 計算・DB保存の正（Source of Truth）は「総チップ数（整数）」。
  - 色別チップ（白=1 / 赤=5 / 緑=25 / 黒=100 / 紫=500 / 金=1000）はアプリ内定義（`*.data.ts`）で保持し、UI描画時に自動両替して表示する。
  - セッション途中のチップ追加（リバイ）に対応し、純収支は `current_chips - (initial_chips + added_chips)` で算出する。
- **チンチロ × スロットの基本仕様**：
  - 基本抽選は実物のサイコロ3つ（`6 × 6 × 6 = 216` 通り、各リール独立1/6）と一致させる。
  - 1・2リールは完全運抽選。3リール目は通常運抽選で、レアに「ビタ押しチャンス」が発動する（発生率は設定パラメータで調整可能）。
  - オンライン対戦時はラグ・公平性のためビタ押し無効。
  - 結果決定（ドメイン）と演出タイムライン生成（カットイン・チャンス・リバース・フリーズ等）と描画スキン（スロットUI / 将来サイコロUI）を分離する。
- **1台回しモードの履歴**：
  - プレイ中は端末内で完結。終了時に精算サマリーを写真フォルダへ画像保存し、ホスト（持ち主）の履歴にも記録する。

---

## 2. ソフトウェアアーキテクチャ

過剰な抽象化は避けつつ、将来の Clean Architecture / DDD 移行・バックエンド移行（Supabase → AWS / GCP + Go / Rust）・IDaaS移行（Supabase Auth → Clerk / Cognito）に耐えられる境界を引く。

```text
src/
├── app/                         # Expo Router（画面ルーティング専用・ロジック禁止）
├── components/                  # 汎用UIコンポーネント（ChipStack, Button 等）
├── domain/                      # 純粋TypeScript（React / Expo / DB / 外部SDK 依存禁止）
│   ├── chips/                   # チップ額面定義・両替・収支計算
│   ├── session/                 # 全ゲーム共通のセッション型・ルール
│   └── games/
│       └── chinchiro/           # 役判定・6x6x6確率・演出Cue生成・状態遷移
├── application/                 # ユースケース境界・利用側ポート（domainのみ依存可）
│   └── onlineChinchiro/         # オンラインチンチロの抽選・手番・役判定・精算境界
├── infrastructure/              # 外部依存の隔離先（移行時はここだけ差し替える）
│   ├── auth/                    # AuthPort + 実装（Google先行、ストア公開時にApple追加）
│   ├── db/                      # Repository Port + Zod検証 + 実装
│   ├── online/                  # オンライン用ポート実装（Supabase直結 / 将来Goクライアント）
│   ├── realtime/                # RoomChannel Port + Broadcast/変更通知実装
│   ├── logger/                  # Logger Port（マルチSink：Sentry + 将来CloudWatch併用）
│   └── device/                  # Haptics / Sound / 結果カード画像保存
├── features/                    # 機能単位のUI・画面固有Hooks（domain + application + infrastructureを接続）
│   ├── auth/
│   ├── friends/
│   ├── online/
│   ├── session/
│   └── games/
│       └── chinchiro/
│           └── renderers/       # 演出スキン差し替え層（slot/、将来 dice/）
└── lib/                         # 最小限の共通ユーティリティ
```

### 依存の方向（機械チェック対象）

- `src/domain/**` → 外部ライブラリ・React・Expo・`application`・`infrastructure`・`features`・`app`・`components` を一切 import しない。
- `src/application/**` → `src/domain/**` のみ import 可。React・Expo・Supabase 等の外部パッケージや `infrastructure` / `features` / `app` / `components` への依存は禁止し、保存・通知・状態反映は利用側定義のポートで注入する。
- `src/features/**` / `src/app/**` / `src/components/**` → Supabase / Sentry 等の外部SDKを直接 import せず、必ず `src/infrastructure/**` 経由で使う。
- バレルファイル（`index.ts` での一括 re-export）は作らない（AI並列実装時のコンフリクト防止）。
- 外部ライブラリは最小限に抑える（状態管理は React 標準で開始）。

### オンラインチンチロのサーバー差し替え境界

- UI（`SlotMachineRenderer` の `rollMode="authoritative"`）は試行ID（`attemptKey`）のみを渡し、返却された抽選識別子（`rollId`）・確定出目・役で既存のスロット演出（フリーストップ・カットイン・フリーズ等）を再生し、確定時に同じ `attemptKey` と `rollId` を送る。画面側で出目を抽選・送信しない。
- `src/application/onlineChinchiro/onlineChinchiroContract.ts` が JSON シリアライズ可能な非同期入出力（`OnlineChinchiroRollRequest` / `ExecuteOnlineChinchiroRollResult` / `EnsureOnlineChinchiroSettlementRequest` 等）と `OnlineChinchiroService` ポートを定義し、現行はアプリ内 TypeScript 実装（`createOnlineChinchiroService`）に `src/infrastructure/online/supabaseOnlineChinchiroPorts.ts` を注入している。
- オンラインチンチロの通常自動精算だけでなく、ホスト遷移時（次局開始・ゲーム切替・セッション終了）と未完了マーカー復旧（`pendingSettlement`）の精算も `OnlineChinchiroService.ensureSettlementPersisted` 経由へ統一している。外部実装（将来 Go クライアント等）を `createOnlineChinchiroRoomBridge` の `service` に差し替えた際、`ensureSettlementPersisted` が未実装であれば旧経路（Supabase 直接の `recordOnlineRound`）へのフォールバック保存を遮断する。
- 将来 Go バックエンドへ精算権限まで切り替える際は、Go API クライアントを `src/infrastructure/online/` に追加して `ensureSettlementPersisted` を実装し、ホスト操作が参照するスナップショットの確定局数（`roundCount`）および未完了マーカー（`pendingSettlement`）の整合を Go 側と揃えた上で有効化する（契約の言語非依存フィクスチャは `src/application/onlineChinchiro/onlineChinchiroContract.fixtures.json`）。

---

## 3. DBスキーマ & マイグレーション設計（過度な正規化なし・Go移行前提）

PostgreSQL 標準機能のみで構成し、DB固有トリガーや複雑なRPCにコアのゲームロジックを持たせない。
認証シークレット（パスワード等）は自前DBに一切持たず、認証基盤へ完全委譲する。

- **スキーマと仮門番（RLS）の2層分離**：
  - `db/schema.sql`：純粋な PostgreSQL テーブル・制約・インデックス定義（SSOT）。**Atlas OSS（`atlas.hcl`、`golang-migrate` 互換形式）** により `db/migrations/*.{up,down}.sql` へ宣言的に差分マイグレーションを自動生成する（本番 DB は前進のみ・`down` はローカル専用）。将来 Go バックエンド（`sqlc` / `golang-migrate`）へ移行した際もそのまま正本として継続利用する。
  - `db/supabase_policies.sql`：バックエンドサーバーが無い期間のみ利用する Supabase 直結用の RLS ポリシーおよび最小限の `security definer` RPC（べき等 SQL）。Go バックエンド新設時にファイルごと廃止できる境界に隔離している。

- **`users`**：`id (uuid)`, `auth_provider`, `auth_subject (unique)`, `display_name`, `friend_code (unique)`, `avatar_url`, `created_at`
  - 全テーブルの外部キーはアプリ独自 `users.id` を参照し、IDaaS乗り換えから戦績を保護する。
- **`friendships`**：`id`, `requester_id`, `addressee_id`, `status ('pending' | 'accepted')`, `created_at`
- **`sessions`**：`id`, `mode ('local' | 'online')`, `status ('waiting' | 'playing' | 'finished')`, `invite_code`, `host_user_id`, `settings_json (jsonb)`, `created_at`, `ended_at`
- **`session_participants`**：`id`, `session_id`, `user_id (nullable: 1台回し未登録ゲストはNULL)`, `display_name`, `seat_order`, `initial_chips`, `added_chips`, `current_chips`
- **`session_rounds`**：`id`, `session_id`, `game_type`, `cycle_no`, `round_no`, `parent_participant_id`, `result_json (jsonb)`, `created_at`

### RLS基本ポリシー

- `users`：更新は本人のみ。閲覧は本人・フレンド・同セッション参加者（申請中 `pending` は表示名・アイコンのみ、戦績は非公開）。
- `friendships`：申請者・受信者のみ閲覧・操作可。
- `sessions` / `session_participants` / `session_rounds`：参加メンバーのみ閲覧可（終了後も履歴として永続閲覧可）。

---

## 4. 監視 & AI-Native 開発運用

- **監視（バグ許容＋最速修正）**：
  - `src/infrastructure/logger/` の `Logger` 経由で記録。アプリ側は Sentry、将来バックエンド追加時は AWS CloudWatch を併用できるマルチSink構造。
- **PR時の常時CI & Merge Queue（爆速・並列実行）**：
  - Biome（Format/Lint） / `tsc --noEmit` / `dependency-cruiser` / `vitest run --changed origin/main` を並列実行。
  - 非 Draft PR に自動で Squash 自動マージを設定し、CI と CodeRabbit レビュー（Public無料）を通過後に GitHub Merge Queue へ自動登録する。
  - Merge Queue 上で最新 `main` と結合した一時コミットに対して必須チェックを再検証し、通過後に `main` へ Squash マージする。
- **週次定期Actions（劣化検知 → 自動Issue起票）**：
  - 全テスト（`vitest run`）、デッドコード検出（`knip`）、ファイル行数チェック（500行注意 / 700行限界、`*.data.ts` 等データ定義ファイルのみ対象外・例外リストなし）。
  - 検出された項目は自動で GitHub Issue を起票する。
