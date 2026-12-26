/**
 * Startet für einen Test die ganze API – mit eigener Datenbank und eigener
 * Ablage in einem Wegwerfordner.
 *
 * Node führt die Quellen in den Tests direkt aus. Deren Importe enden auf
 * `.js`, weil sie im Container so heissen; hier zeigen sie wieder auf `.ts`.
 * Darum lädt dieses Modul die App erst, wenn beides eingerichtet ist.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { FastifyInstance } from 'fastify'

registerHooks({
  resolve(specifier, context, naechster) {
    const eigenes = context.parentURL?.includes('/apps/api/src/') ?? false
    return naechster(
      eigenes && /^\.\.?\/.*\.js$/.test(specifier) ? specifier.replace(/\.js$/, '.ts') : specifier,
      context,
    )
  },
})

export interface TestPerson {
  id: string
  name: string
  cookies: Record<string, string>
}

export interface TestApp {
  app: FastifyInstance
  /** Verwalter des Haushalts. */
  anna: TestPerson
  beat: TestPerson
  ordner: string
  beende: () => Promise<void>
}

export async function starteApp(umgebung: Record<string, string> = {}): Promise<TestApp> {
  const ordner = mkdtempSync(join(tmpdir(), 'manager-test-'))
  Object.assign(process.env, {
    NODE_ENV: 'production',
    LOG_LEVEL: 'fatal',
    SESSION_SECRET: 'nur-fuer-tests-0123456789-abcdefghij',
    DB_DIR: join(ordner, 'db'),
    STORAGE_DIR: join(ordner, 'ablage'),
    ...umgebung,
  })

  const { closeDb, runMigrations } = await import('../db/index.ts')
  runMigrations()
  const { seedCategories } = await import('../db/seed.ts')
  await seedCategories()
  const { createUser } = await import('../lib/users.ts')
  const { createSession, SESSION_COOKIE } = await import('../auth/session.ts')
  const { ADMIN_EMAILS } = await import('@manager/shared')

  const person = async (name: string, email: string): Promise<TestPerson> => {
    const { id } = await createUser({ name, email, password: 'ein-langes-passwort' })
    const { token } = await createSession(id)
    return { id, name, cookies: { [SESSION_COOKIE]: token } }
  }
  const anna = await person('Anna', ADMIN_EMAILS[0] as string)
  const beat = await person('Beat', 'beat@example.com')

  const { buildApp } = await import('../app.ts')
  const app = await buildApp()
  await app.ready()

  return {
    app,
    anna,
    beat,
    ordner,
    async beende() {
      await app.close()
      closeDb()
      rmSync(ordner, { recursive: true, force: true })
    },
  }
}
