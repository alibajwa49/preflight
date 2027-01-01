import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/", ".next/", "next-env.d.ts", "test-results/", "coverage/"] },
  ...tseslint.configs.strict,
  {
    // fast-check 5 properties return a promise. Un-awaited, a failure is reported as a pass.
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: { "@typescript-eslint/no-floating-promises": "error" },
  },
  {
    // The preview, the rules and the card's words must stay pure: no database, network, file or clock access.
    files: ["src/preview/**/*.ts", "src/rules/**/*.ts", "src/card/words.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: "^(?!\\./|\\.\\./(preview|rules)/)", message: "This file may only import the preview, the rules and its own folder." }] },
      ],
      "no-restricted-globals": ["error", "Date", "fetch", "process", "console"],
      "no-restricted-properties": ["error", { object: "Math", property: "random" }],
    },
  },
);
