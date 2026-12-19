/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "循環依存は禁止です。共通型や純粋ロジックを別モジュールへ切り出してください。",
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: "domain-no-upper-or-infra-layers",
      severity: "error",
      comment:
        "src/domain は純粋ドメイン層です。application / infrastructure / features / app / components を import できません。",
      from: {
        path: "^src/domain/",
      },
      to: {
        path: "^src/(application|infrastructure|features|app|components)/",
      },
    },
    {
      name: "domain-no-external-dependencies",
      severity: "error",
      comment:
        "src/domain は外部パッケージ（React / Expo / Supabase / Zod / Node標準モジュール等）へ依存禁止です。純粋 TypeScript で実装してください。",
      from: {
        path: "^src/domain/",
        pathNot: "\\.test\\.ts$",
      },
      to: {
        dependencyTypes: ["core", "npm", "npm-dev", "npm-optional", "npm-peer"],
      },
    },
    {
      name: "application-no-ui-or-infra-layers",
      severity: "error",
      comment:
        "src/application はユースケース境界層です。infrastructure / features / app / components を import できず、利用側ポート経由で注入してください。",
      from: {
        path: "^src/application/",
      },
      to: {
        path: "^src/(infrastructure|features|app|components)/",
      },
    },
    {
      name: "application-no-external-dependencies",
      severity: "error",
      comment:
        "src/application は外部パッケージ（React / Expo / Supabase / Node標準モジュール等）へ依存禁止です。純粋 TypeScript と src/domain のみで実装してください。",
      from: {
        path: "^src/application/",
        pathNot: "\\.test\\.ts$",
      },
      to: {
        dependencyTypes: ["core", "npm", "npm-dev", "npm-optional", "npm-peer"],
      },
    },
    {
      name: "ui-no-direct-external-sdk",
      severity: "error",
      comment:
        "app / features / components から外部SDK（Supabase / Sentry 等）を直接 import 禁止です。src/infrastructure の Port 経由で利用してください。",
      from: {
        path: "^src/(app|features|components)/",
      },
      to: {
        path: "^node_modules/(@supabase|@sentry)/",
      },
    },
    {
      name: "app-no-direct-infrastructure",
      severity: "error",
      comment:
        "src/app はルーティング専用です。src/infrastructure を直接呼ばず src/features 経由にしてください。",
      from: {
        path: "^src/app/",
      },
      to: {
        path: "^src/infrastructure/",
      },
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules",
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: "tsconfig.json",
    },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
    },
  },
};
