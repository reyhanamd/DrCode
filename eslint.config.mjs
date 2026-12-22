import { FlatCompat } from '@eslint/eslintrc';
import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import { dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: ['.next/**', 'node_modules/**', 'dist/**', '.playwright-cli/**', 'next-env.d.ts'],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  firebaseRulesPlugin.configs['flat/recommended'],
];

export default eslintConfig;
