/**
 * ESLint for the API. There was no config in this repo at all until now, so
 * `npm run lint` exited 2 for everyone and the check had been dead since the
 * project started.
 *
 * Two deliberate choices, both about making the check worth running:
 *
 * 1. **Formatting is not linted here.** `eslint-config-prettier` comes last and
 *    switches off every stylistic rule. Formatting is already `npm run format`'s
 *    job, and wiring Prettier in as a lint plugin on a codebase that has never
 *    been linted buys thousands of errors that say nothing about correctness.
 *
 * 2. **No `parserOptions.project`.** Type-aware rules would need a full
 *    programme build on every run; the syntactic set catches the mistakes that
 *    actually ship here and runs in seconds.
 *
 * The lint script does NOT carry `--fix` — a check that rewrites source as a
 * side effect cannot be run safely by anything automated. `npm run lint:fix` is
 * there when you mean it.
 */
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'prettier',
  ],
  env: { node: true, es2022: true, jest: true },
  ignorePatterns: ['dist/', 'node_modules/', 'web-admin/', 'mobile-*/', 'marketing/', '.eslintrc.cjs'],
  rules: {
    // Nest's DI and TypeORM's raw-query results make `any` unavoidable at the
    // edges; the typechecks are the real guard there.
    '@typescript-eslint/no-explicit-any': 'off',
    // Decorator-heavy constructors and interface stubs trip this constantly.
    '@typescript-eslint/no-empty-function': 'off',
    '@typescript-eslint/no-empty-interface': 'off',
    // An unused argument named `_x` is documentation, not dead code.
    // `ignoreRestSiblings` is what makes `const { secret, ...rest } = x` legal:
    // naming a property in order to drop it from the rest is the point of the
    // line, not an oversight.
    '@typescript-eslint/no-unused-vars': ['error', {
      argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true,
    }],
    'no-unused-vars': 'off',
    // U+00A0 and U+202F appear ON PURPOSE inside the import and bank-statement
    // regexes: South African spreadsheet and bank exports use a non-breaking or
    // narrow no-break space as the thousands separator, and those character
    // classes exist to strip it before parsing an amount. "Cleaning up" the
    // literal would quietly break money parsing on every import. It stays an
    // error in ordinary code, where it is a typo.
    'no-irregular-whitespace': ['error', { skipRegExps: true, skipTemplates: true, skipComments: true }],
  },
};
