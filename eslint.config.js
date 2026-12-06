import stylistic from '@stylistic/eslint-plugin';
import tseslint from 'typescript-eslint';

// Only the house rules from AGENTS.md; type checking stays with tsc.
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
];
