import release from '../../config/online.json'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { managedPublic23, profiles23 } from '../../packages/contracts/src/profiles23'

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
}
// Vite is an alternative to the test SPA adapter, never a gateway to Firebase.
const target = 'http://127.0.0.1:' + profiles23.test.port
const common = {
  host: '127.0.0.1',
  strictPort: true,
  headers,
  proxy: { '/api': target, '/student/': target },
  port: Number(new URL(profiles23.test.origin).port),
}
export default defineConfig(({ command, mode, isPreview }) => {
  const online = mode === 'online-pc' || mode === 'online-rehearsal'
  const published = mode === 'online-pc'
  const browserOrigin = published ? release.origin : 'https://127.0.0.1:9075'
  const offline = mode === 'managed-offline'
  if (offline && (command !== 'build' || isPreview)) throw Error('Offline rendering only')
  const publicProfiles = online
    ? [{ profile: 'online-pc', projectId: 'an-binh', origin: browserOrigin }]
    : offline
      ? [
          managedPublic23({
            profile: process.env.V23_PROFILE,
            projectId: process.env.V23_MANAGED_PROJECT,
            origin: process.env.V23_BROWSER_ORIGIN,
          }),
        ]
      : Object.values(profiles23)
  return {
    envDir: online ? false : undefined,
    define: {
      'import.meta.env.ONLINE': JSON.stringify(online),
      'import.meta.env.CLOSED': JSON.stringify(published && release.mode !== 'LIVE'),
      __BROWSER_PROFILES__: JSON.stringify(
        publicProfiles.map(({ profile, projectId, origin }) => ({
          profile,
          projectId,
          origin,
        })),
      ),
    },
    build: {
      manifest: !online,
      rollupOptions: {
        input: {
          main: fileURLToPath(new URL('index.html', import.meta.url)),
          ...(!online ? { student: fileURLToPath(new URL('student.html', import.meta.url)) } : {}),
        },
      },
    },
    plugins: [react(), tailwindcss()],
    optimizeDeps: { include: ['lucide-react', 'zustand', 'react-router-dom', 'zod', 'phaser'] },
    server: {
      ...common,
      fs: {
        deny: [
          '**/MASTER_PROMPT*',
          '**/mln131/**',
          '**/private/**',
          '**/.local/**',
          '**/.env*',
          '**/.git/**',
          '**/*.{crt,pem}',
        ],
        allow: [
          '.',
          '../../packages',
          '../../content/maps',
          '../../content/history/sources.json',
          '../../node_modules',
        ].map((rel) => fileURLToPath(new URL(rel, import.meta.url))),
      },
    },
    preview: common,
  }
})
