// Lint configuration for the extension source, its tests and the tooling.
import eslintRecommended from '@eslint/js';
import prettierRules from 'eslint-config-prettier';
import globalsLib from 'globals';
import tse from 'typescript-eslint';

// Generated or third-party code that should never be linted.
const ignoredPaths = ['dist/', 'coverage/', 'node_modules/', 'src/search/snowball/'];

// The type-aware rules shared by every TypeScript file.
const typeAwareConfig = {
  languageOptions: {
    // Browser and WebExtension globals are available everywhere.
    globals: { ...globalsLib.browser, ...globalsLib.webextensions },
    parserOptions: {
      projectService: true, // resolve the nearest tsconfig automatically
      tsconfigRootDir: import.meta.dirname, // config sits at the project root
    },
  },
  rules: {
    '@typescript-eslint/consistent-type-imports': 'error', // use `import type`
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }], // `_` is allowed
  },
};

// Plain JavaScript and ESM files are not part of a tsconfig project.
const plainScriptConfig = {
  files: ['**/*.js', '**/*.mjs'], // only JavaScript sources
  extends: [tse.configs.disableTypeChecked],
  languageOptions: { globals: globalsLib.node },
};

export default tse.config(
  { ignores: ignoredPaths },
  eslintRecommended.configs.recommended,
  ...tse.configs.recommendedTypeChecked,
  typeAwareConfig,
  plainScriptConfig,
  prettierRules,
);
