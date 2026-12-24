# setcraft

Prepara sesiones de DJ por fases a partir de estilo, BPM y popularidad, y las exporta a Spotify. En construcción: por ahora solo muestra el estado de la API y de la base de datos.

## Arrancar en local

Requisitos: Node 24 (la versión de producción), pnpm 12 y Docker con Compose (por ejemplo, Colima).

```sh
pnpm install
pnpm dev
```

Arranca PostgreSQL 17 en Docker, aplica las migraciones y levanta la API y la web en <http://127.0.0.1:5173>. No hace falta configurar nada. Usa `127.0.0.1` y no `localhost`, que Spotify no admite.

Para usar otra base de datos, copia `.env.example` a `.env` y define `DATABASE_URL`. Los tests no la usan.

## Comprobaciones

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm exec playwright install chromium   # solo la primera vez
pnpm e2e
```

`pnpm test` y `pnpm e2e` arrancan la base de datos local si no hay `DATABASE_URL`, ignoran `.env` y se niegan a usar una base que no esté en tu equipo. La base se detiene con `docker compose down`.

## Producción

Vercel (web y API en el mismo dominio) y Neon (PostgreSQL 17, Fráncfort), en sus planes gratuitos. Terraform (1.17) define ambos en `infra/`: `modules/database` es Neon y `modules/hosting` es Vercel. Todavía no está desplegado.

La primera puesta en marcha se hace con el asistente, desde tu equipo:

```sh
./scripts/setup-wizard.sh
```

Necesita Terraform, `jq`, `curl` y pnpm. Pide las claves de Neon y Vercel sin escribirlas en disco, aplica Terraform tras enseñar el plan, aplica las migraciones, despliega la rama `main` de GitHub, comprueba `/` y `/api/health`, y guía el alta de la app de Spotify. Se puede volver a ejecutar; en los ajustes opcionales, `-` borra el valor guardado.

Antes de migrar exige que tu copia esté limpia y en el último commit de `main` en GitHub, para que las migraciones y el despliegue sean del mismo código.

- El estado de Terraform vive fuera del repositorio, en `~/.config/setcraft/terraform/`. No guarda la contraseña de la base: la cadena de conexión pasa de Neon a Vercel sin escribirse. Haz copia; si lo pierdes hay que importar los recursos.
- Si cambias la contraseña en Neon, sube `TF_VAR_database_url_version` (por defecto 1), aplica, vuelve a desplegar y conserva ese valor.
- Vercel despliega cada cambio de `main`, pero **no aplica las migraciones**. Con un esquema nuevo, vuelve a ejecutar el asistente o copia la cadena directa de la consola de Neon y pégala cuando la pida esta orden de zsh, para que no quede en el historial:
  `read -rs "DATABASE_URL?Cadena de Neon: " && DATABASE_URL="$DATABASE_URL" pnpm --filter @setcraft/api db:migrate; unset DATABASE_URL`
- Cambios en `infra/`: ejecuta el asistente, o `terraform -chdir=infra init -backend-config="path=$HOME/.config/setcraft/terraform/terraform.tfstate"` y `apply`, con `NEON_API_KEY`, `VERCEL_API_TOKEN` y los `TF_VAR_*` en el entorno. Los que guardó el asistente están en `~/.config/setcraft/setup.env`; `TF_VAR_spotify_client_id` es el `SPOTIFY_CLIENT_ID` de `.env`. Si omites alguno, Terraform deshará ese ajuste.
- Si Terraform falla con «Unexpected Identity Change» (fallo del proveedor de Vercel 5.34.0 sin equipo), vuelve a ejecutar el asistente: reimporta el proyecto.
- A mano, en Vercel: acceso de su app de GitHub al repositorio y exclusión del uso de datos para entrenar IA.
