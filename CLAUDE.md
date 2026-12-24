# setcraft

Generador de sesiones de DJ. Ficha, decisiones y plan: vault, `Proyectos/setcraft/Ficha.md`.

- Stack: monorepo pnpm, TypeScript, Vue 3, Express 5, Drizzle, PostgreSQL.
- Repositorio público: nunca secretos ni datos personales.
- Spotify: solo se guardan identificadores; su contenido no se envía a modelos de IA.

## Comandos

- `pnpm dev`: base de datos, migraciones, API y web en `http://127.0.0.1:5173` (nunca `localhost`).
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (Vitest con PostgreSQL real), `pnpm e2e` (build y Playwright).
- `pnpm db:generate` tras cambiar `apps/api/src/db/schema.ts`; `pnpm db:migrate` aplica.

## Estructura

- `apps/web`: Vue. Todo texto visible va en `src/locales/es.json` y `en.json`.
- `apps/api`: Express. Cada módulo de `src/modules/` solo se importa por su `index` (regla de lint).
- `packages/shared`: esquemas Zod del contrato de la API.
- `scripts/build-vercel.mjs`: genera `.vercel/output` (web estática y API en una función).
- `infra/`: Terraform de producción (un módulo por proveedor). `scripts/setup-wizard.sh`: primera puesta en marcha y cambio de claves; no editar la biblioteca sobre la marca `STAGES`.
- `scripts/deploy.sh`: lo que ejecuta `.github/workflows/deploy.yml`; reutiliza funciones del asistente.

## Producción

- Al fusionar en `main`, GitHub Actions prueba, aplica Terraform (con aprobación si hay cambios), migra, publica y comprueba. Vercel no publica por su cuenta.
- El despliegue se define con Terraform. Estado en un proyecto de Neon aparte (backend `pg`); claves por entorno, en el llavero de macOS o en el entorno `production` de GitHub, nunca en archivos.
- Los registros de la CI son públicos: nada imprime claves, cadenas de conexión ni el ID del propietario. Acciones fijadas por SHA.
- Las migraciones deben ser compatibles hacia atrás.
- Ningún agente ejecuta el asistente ni `terraform apply` sin permiso.
