import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Catch accidental undefined variables such as a removed declaration that is
  // still referenced (next's presets do not enable this by default).
  {
    files: ["capture-extension/**/*.js", "scripts/**/*.mjs", "scripts/lib/**/*.mjs"],
    languageOptions: {
      globals: { chrome: "readonly", window: "readonly", document: "readonly", location: "readonly" },
    },
    rules: { "no-undef": "error" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
