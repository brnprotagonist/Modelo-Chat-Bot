import eslint from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.output/**',
      '**/.eve/**',
      '.worktrees/**',
      'landing/**',
      'docs/design/**',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      // 11 violações pré-existentes de exhaustive-deps; warn até corrigi-las uma a uma.
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['e2e/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.property.name='getByRole'] > ObjectExpression:not(:has(> Property[key.name='exact'])) > Property[key.name='name'][value.type='Literal']:not([value.regex])",
          message:
            'Use exact: true (ou uma regex ancorada ^…$) no name do getByRole: sem isso o Playwright casa por substring.',
        },
        {
          selector:
            "CallExpression[callee.property.name='getByRole'] > ObjectExpression:not(:has(> Property[key.name='exact'])) > Property[key.name='name'][value.type='TemplateLiteral']",
          message:
            'Use exact: true (ou uma regex ancorada ^…$) no name do getByRole: sem isso o Playwright casa por substring.',
        },
      ],
    },
  },
);
