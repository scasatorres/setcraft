# setcraft

Generador de sesiones de DJ. Ficha, decisiones y plan: vault, `Proyectos/setcraft/Ficha.md`.

- Stack: monorepo pnpm, TypeScript, Vue 3, Express 5, Drizzle, PostgreSQL.
- Repositorio público: nunca secretos ni datos personales.
- Spotify: de Spotify solo se guardan identificadores. Los títulos y artistas vienen de ReccoBeats. Ni unos ni otros se envían a modelos de IA.

## Comandos

- `pnpm dev`: base de datos, migraciones, API y web en `http://127.0.0.1:5173` (nunca `localhost`).
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (Vitest con PostgreSQL real), `pnpm e2e` (build y Playwright).
- `pnpm db:generate` tras cambiar `apps/api/src/db/schema.ts`; `pnpm db:migrate` aplica.

## Estructura

- `apps/web`: Vue. Todo texto visible va en `src/locales/es.json` y `en.json`.
- `apps/api`: Express. Cada módulo de `src/modules/` solo se importa por su `index` (regla de lint).
- `packages/shared`: esquemas Zod del contrato de la API.
- `scripts/build-vercel.mjs`: genera `.vercel/output` (web estática y API en una función).
- `infra/`: Terraform de producción (un módulo por proveedor). `scripts/setup-wizard.sh`: primera puesta en marcha; no editar la biblioteca sobre la marca `STAGES`.

## Producción

- El despliegue se define con Terraform. Estado fuera del repositorio; claves por entorno o en el llavero de macOS, nunca en archivos.
- Fusionar en `main` despliega sin aprobación (`.github/workflows/deploy.yml`). Borrar o recrear el proyecto de Vercel o de Neon falla salvo lanzando `Deploy` a mano con `allow_destroy`; el de Neon exige además quitar `prevent_destroy` en `infra/modules/database`.
- Las migraciones deben ser compatibles hacia atrás: se aplican con la versión anterior aún publicada.
- Ningún agente ejecuta el asistente ni `terraform apply` sin permiso.
