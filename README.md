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

Pensado para Vercel (web y API en el mismo dominio) y Neon. Todavía no está desplegado.

- En Vercel, define `DATABASE_URL` con la cadena de conexión de Neon (con `sslmode=require`). No la guardes en el repositorio.
- Define también `ENABLE_EXPERIMENTAL_COREPACK=1` para que Vercel use la versión de pnpm del proyecto (sin comprobar hasta el primer despliegue).
- Las migraciones no se aplican al desplegar. Ejecútalas a mano desde tu equipo, pegando la cadena cuando la pida para que no quede en el historial:

```sh
read -rs "DATABASE_URL?Cadena de Neon: " && DATABASE_URL="$DATABASE_URL" pnpm --filter @setcraft/api db:migrate; unset DATABASE_URL
```

La orden `read` es de zsh; en bash, `read -rsp "Cadena de Neon: " DATABASE_URL`.
