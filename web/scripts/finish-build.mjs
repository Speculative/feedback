import { copyFile } from 'node:fs/promises'

await copyFile(
  new URL('../src/SiteFeedback.css', import.meta.url),
  new URL('../dist/SiteFeedback.css', import.meta.url),
)
await copyFile(
  new URL('./entry.js', import.meta.url),
  new URL('../dist/entry.js', import.meta.url),
)
await copyFile(
  new URL('../../LICENSE', import.meta.url),
  new URL('../dist/LICENSE', import.meta.url),
)
