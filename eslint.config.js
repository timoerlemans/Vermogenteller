import stylistic from '@stylistic/eslint-plugin';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// The house rules from AGENTS.md and the rules of hooks; type checking stays with tsc.
export default [
  { ignores: ['dist/', 'node_modules/', '.wrangler/', '.remember/', 'test-results/', 'playwright-report/'] },
  {
    files: ['**/*.{ts,tsx,js,mjs,cjs}'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@stylistic': stylistic },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@stylistic/semi': ['error', 'always'],
      '@stylistic/member-delimiter-style': 'error',
      '@stylistic/block-spacing': 'error',
      curly: ['error', 'all'],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // A spec that takes test from Playwright itself would silently measure no browser coverage.
    files: ['e2e/**/*.spec.ts'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { paths: [{
        name: '@playwright/test', allowTypeImports: true,
        message: 'Importeer test en expect uit ./coverage.ts, zodat de test meetelt in de browsercoverage.',
      }] }],
    },
  },
];
