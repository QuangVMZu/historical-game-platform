import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
export const domainPath = resolve('.local/online/domain.cjs')
export async function compile(outfile = domainPath) {
  // This entry deliberately has no emulator, realtime mirror or demo provider.
  const result = await build({
    stdin: {
      contents: `
 export {classroomAdapter} from './classroom23'
 export {defenseRoom} from './defense-room'
 export {forget24} from './event-store24'
 export {defense} from './defense'
 export {defenseContent,issueDefense,gradeDefense} from './defense-content'
 export {Failure} from './errors'
 export {changes,roles} from '../../../packages/contracts/src'
 export {inspectDefense} from '../../../packages/contracts/src/defense-content-editor'
 export {isAnBinh,anBinhVersion} from '../../../packages/contracts/src/defense-content'
 export * from '../../../packages/contracts/src/pacing24'
 export {ordered} from './event24'
 `,
      resolveDir: resolve('apps/functions/src'),
      loader: 'ts',
    },
    platform: 'node',
    target: 'node22',
    bundle: true,
    format: 'cjs',
    outfile,
    metafile: true,
    packages: 'external',
    plugins: [
      {
        name: 'online-only',
        setup(ctx) {
          ctx.onResolve(
            { filter: /^(?:\.\/projection|.*\/content\/defense\/demo\.json)$/ },
            ({ path }) => ({ path, namespace: 'offline' }),
          )
          ctx.onLoad({ filter: /.*/, namespace: 'offline' }, ({ path }) => ({
            contents: path.endsWith('.json')
              ? 'export default []'
              : `
 export function mirror(){throw Error("Offline projection disabled")}
 export const reconcile=mirror, deferred=mirror`,
          }))
        },
      },
    ],
  })
  const modules = Object.keys(result.metafile.inputs)
  if (
    modules.some(
      (s) =>
        !s.startsWith('offline:') &&
        /private|demo\.json|provider23|firebase|media\.ts|questions\.ts|projection\.ts/.test(s),
    )
  )
    throw Error('Offline dependency')
  const imports = Object.values(result.metafile.outputs)[0].imports
  if (
    imports.some(
      ({ path }) => !path.startsWith('node:') && !['zod', 'csv-parse/sync', 'fflate'].includes(path),
    )
  )
    throw Error('Unexpected runtime import: ' + imports.map((x) => x.path).join(','))
  return loadDomain(outfile)
}
export function loadDomain(outfile = domainPath) {
  const hash = createHash('sha256').update(readFileSync(outfile)).digest('hex')
  return { ...require(resolve(outfile)), hash }
}
