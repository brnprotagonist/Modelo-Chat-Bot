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
      // exhaustive-deps como erro: dependência omitida só com justificativa no ponto.
      'react-hooks/exhaustive-deps': 'error',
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
        {
          selector:
            "CallExpression[callee.property.name='getByRole'] > ObjectExpression > Property[key.name='name'][value.type='Literal'][value.regex]:not([value.regex.pattern=/^\\^/])",
          message: 'Ancore a regex do name do getByRole com ^ (e $ quando o nome é completo).',
        },
      ],
    },
  },
);
