// ESLint 10 flat config (D-05) — boring, upstream-maintained presets only.
// No type-checked rules yet: keeps the gate under the 15s sampling budget
// (01-VALIDATION.md). js.recommended + typescript-eslint.recommended cover all
// packages; react-hooks/react-refresh apply to the client only.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default defineConfig([
  // Generated, vendored, and tooling trees are never linted.
  globalIgnores([
    "**/node_modules/**",
    "**/dist/**",
    "apps/server/src/generated/**", // generated Prisma client (gitignored)
    ".planning/**",
    ".zcode/**",
    "package-lock.json",
  ]),

  // Baseline for every package.
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // D-05: the phase's fetch-test mocks legitimately receive arguments their
  // implementations ignore — the tests assert via the mock's recorded calls
  // (e.g. apps/client/src/auth/auth.screens.test.tsx:311 reads
  // fetchMock.mock.calls[0]?.[0]). An underscore prefix already marks those
  // args as intentionally unused, so the config honors that convention
  // instead of failing the lint gate.
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },

  // Server-side packages run in Node.
  {
    files: ["packages/shared/**/*.ts", "apps/server/**/*.ts"],
    languageOptions: { globals: globals.node },
  },

  // Client runs in the browser and carries the React rules.
  // react-hooks 7.1.1's shipped configs use eslintrc-style `plugins` arrays
  // (flat-invalid even under `configs.flat`), so the plugin object is
  // registered here and the recommended rule set applied directly.
  {
    files: ["apps/client/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs["recommended-latest"].rules,
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["apps/client/**/*.{ts,tsx}"],
    plugins: { "react-refresh": reactRefresh },
    rules: { "react-refresh/only-export-components": "warn" },
  },

  // Vendored shadcn/ui registry components (base-nova style, flat in client
  // src/ per shadcn 4.x layout). They export variant constants
  // (buttonVariants, badgeVariants, …) by design, so the component-only
  // export rule does not apply. Extend the brace list when `npx shadcn add`
  // introduces new components in later phases.
  {
    files: [
      "apps/client/src/{alert,badge,button,card,checkbox,field,input-otp,input,label,select,separator,skeleton,textarea}.tsx",
    ],
    rules: { "react-refresh/only-export-components": "off" },
  },
]);
