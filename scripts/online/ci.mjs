import { execFileSync } from 'node:child_process'
import { audit } from './audit.mjs'
audit()
const run = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' })
run('node_modules/typescript/bin/tsc', '-p', 'tsconfig.online.json')
run(
  'node_modules/eslint/bin/eslint.js',
  'apps/online',
  'apps/web/src',
  'packages',
  'apps/functions/src',
  'scripts/online',
  'tests/online',
  '--max-warnings',
  '0',
)
run('--test', 'tests/online/contract.test.mjs')
