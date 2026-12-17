import firebaseRulesPlugin from "@firebase/eslint-plugin-security-rules";

export default [
  {
    ignores: ["dist/**/*", "src/**/*", "tests/**/*", "*.ts", "*.cjs"],
  },
  firebaseRulesPlugin.configs["flat/recommended"],
];
