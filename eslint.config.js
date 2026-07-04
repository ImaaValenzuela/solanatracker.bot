module.exports = [
  {
    ignores: ["node_modules/**"]
  },
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: {
        // Node.js globals
        console: "readonly",
        process: "readonly",
        __dirname: "readonly",
        require: "readonly",
        module: "readonly",
        exports: "readonly",
        setInterval: "readonly",
        setTimeout: "readonly"
      }
    },
    rules: {
      "no-unused-vars": ["warn", { "argsIgnorePattern": "^_" }],
      "no-undef": "error",
      "no-empty": "warn"
    }
  },
  {
    files: ["dashboard/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: {
        // Browser globals
        window: "readonly",
        document: "readonly",
        WebSocket: "readonly",
        console: "readonly",
        localStorage: "readonly",
        navigator: "readonly",
        AudioContext: "readonly",
        webkitAudioContext: "readonly",
        setTimeout: "readonly",
        setInterval: "readonly",
        Date: "readonly",
        alert: "readonly",
        confirm: "readonly",
        fetch: "readonly"
      }
    }
  }
];
