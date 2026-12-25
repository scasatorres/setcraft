#!/usr/bin/env bash
# What .github/workflows/deploy.yml runs, with the keys and settings in the
# environment: ./scripts/deploy.sh apply|release
# The logs of this repository are public: print no key, connection string or ID
# of the owner.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Its helpers: tf, migrate_database, find_domain, check_site and the messages.
source scripts/setup-wizard.sh

# To stderr: it is also called inside $(...).
die() {
  warn "$1" >&2
  exit 1
}

# Without one of these Terraform would undo what it configured.
require() {
  local name missing=""
  for name in "$@"; do
    [[ -n "${!name:-}" ]] || missing+=" $name"
  done
  [[ -z "$missing" ]] \
    || die "Faltan en el entorno «production»:$missing. Ejecuta ./scripts/setup-wizard.sh."
}

# A «Re-run» of an old run would publish old code and apply old infrastructure.
require_tip() {
  local tip
  [[ -n "${GITHUB_SHA:-}" ]] || return 0
  tip=$(git ls-remote origin refs/heads/main) || die "No he podido consultar la punta de main."
  [[ "${tip%%[[:space:]]*}" == "$GITHUB_SHA" ]] \
    || die "Este commit ya no es la punta de main: no toco producción. Lanza «Deploy» sobre main."
}

terraform_init() {
  tf init -input=false -lockfile=readonly || die "Ha fallado «terraform init»."
}

# guarded_deletions FILE: the addresses of the projects that a saved plan deletes,
# also to replace them: with them go the database or the domain. The JSON has
# secrets: it only goes through the pipe.
guarded_deletions() {
  tf show -json "$1" | jq -er 'if .format_version == null then error("no plan") else
    [.resource_changes[]?
      | select(.type == "vercel_project" or .type == "neon_project")
      | select(.change.actions | index("delete"))
      | .address] | join(" ")
  end'
}

# Applies exactly the plan it has checked. A saved plan holds secrets: it stays
# out of the repository and is deleted on exit.
apply_changes() {
  local plan deletions
  require TF_VAR_owner_spotify_id TF_VAR_spotify_client_id TF_VAR_project_name \
    TF_VAR_vercel_team TF_VAR_production_domain
  terraform_init
  PLAN_DIR=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/plan.XXXXXX") || die "No he podido crear la carpeta del plan."
  trap 'rm -rf "$PLAN_DIR"' EXIT
  plan="$PLAN_DIR/tfplan"
  tf plan -input=false -out="$plan" || die "Ha fallado «terraform plan»."
  deletions=$(guarded_deletions "$plan") || die "No he podido revisar el plan: no aplico nada."
  if [[ -n "$deletions" ]]; then
    [[ "${ALLOW_DESTROY:-}" == true ]] \
      || die "El plan borra o recrea $deletions: no aplico nada. Si es a propósito, lanza «Deploy» a mano sobre main marcando «allow_destroy»."
    warn "El plan borra o recrea $deletions: permitido en esta ejecución."
  fi
  tf apply -input=false "$plan" || die "Ha fallado «terraform apply»."
}

# A state without outputs gives an empty value and no error.
output() {
  local value
  value=$(tf output -raw "$1") && [[ -n "$value" ]] || die "El estado de Terraform no tiene «$1»."
  printf '%s' "$value"
}

# check_login DOMAIN: the start of the login leads to Spotify and back to DOMAIN.
# It fails if the app has no login configured or another PUBLIC_URL.
check_login() {
  local answer url
  answer=$(curl -sS --max-time 30 -X POST -H "Origin: https://$1" "https://$1/api/auth/login") || answer=""
  url=$(printf '%s' "$answer" | jq -r '.url // empty' 2>/dev/null) || url=""
  if [[ "$url" != "https://accounts.spotify.com/authorize?"* \
    || "$url" != *"redirect_uri=https%3A%2F%2F$1%2Fapi%2Fauth%2Fcallback"* ]]; then
    warn "El inicio de login no lleva a Spotify con la vuelta a https://$1."
    return 1
  fi
  say "El inicio de login lleva a Spotify."
}

# neon_url project database role pooled: the connection string Neon gives for them.
neon_url() {
  local url
  url=$(neon_api "/projects/$1/connection_uri?database_name=$2&role_name=$3&pooled=$4" \
    | jq -r '.uri // empty') && [[ -n "$url" ]] \
    || { warn "Neon no ha devuelto la cadena de conexión." >&2; return 1; }
  printf '%s' "$url"
}

# app_password OWNER_URL: the password of the role setcraft_app, derived from that
# of the owner as infra/modules/database/app_url.tf does.
app_password() {
  local pattern='^[a-z]+://[^:/@]+:([^@]+)@'
  [[ "$1" =~ $pattern ]] || { warn "La cadena de conexión no tiene contraseña." >&2; return 1; }
  printf 'setcraft_app:%s' "${BASH_REMATCH[1]}" | shasum -a 256 | cut -c1-64
}

# app_role project database owner: creates the role the API connects with, and checks
# that it logs in through the pooler. Secrets only go through the environment.
app_role() {
  local direct pooled password
  direct=$(neon_url "$1" "$2" "$3" false) || return 1
  mask_connection "$direct"
  pooled=$(neon_url "$1" "$2" "$3" true) || return 1
  mask_connection "$pooled"
  password=$(app_password "$direct") || return 1
  mask "$password"
  DATABASE_URL="$direct" DATABASE_POOLER_URL="$pooled" APP_DATABASE_PASSWORD="$password" \
    pnpm --filter @setcraft/api db:app-role
}

# Migrations first: if they or the role fail, nothing is published.
release() {
  local project database user team expected
  terraform_init
  project=$(output neon_project_id)
  database=$(output neon_database_name)
  user=$(output neon_database_user)
  PROJECT_ID=$(output vercel_project_id)
  team=$(output vercel_team_id)
  expected=$(output production_domain)
  migrate_database "$project" "$database" "$user" || die "No se han aplicado las migraciones."
  app_role "$project" "$database" "$user" || die "No se ha preparado el rol de la aplicación."
  pnpm build || die "Ha fallado «pnpm build»."
  VERCEL_TOKEN="$VERCEL_API_TOKEN" VERCEL_ORG_ID="$team" VERCEL_PROJECT_ID="$PROJECT_ID" \
    pnpm exec vercel deploy --prebuilt --prod --yes || die "No se ha publicado el despliegue."
  team_query "$team"
  find_domain "$expected" || die "No he podido consultar los dominios del proyecto en Vercel."
  [[ "$DOMAIN" == "$expected" ]] \
    || die "La dirección de producción es $DOMAIN, no $expected: ponla con ./scripts/setup-wizard.sh."
  check_site "$DOMAIN" || die "La web publicada no responde como debe."
  check_login "$DOMAIN" || die "El login publicado no responde como debe."
}

# The keys reach only the command that needs each one, not pnpm or curl.
export -n NEON_API_KEY VERCEL_API_TOKEN PG_CONN_STR TF_VAR_owner_spotify_id
# The workflow sets every setting; an unset one is empty, which Terraform would take as its value.
for name in $(compgen -e TF_VAR_); do
  [[ -n "${!name}" ]] || unset "$name"
done
require NEON_API_KEY VERCEL_API_TOKEN PG_CONN_STR
mask_connection "$PG_CONN_STR"
require_tip

case "${1:-}" in
  apply) apply_changes ;;
  release) release ;;
  *) die "Uso: ./scripts/deploy.sh apply|release" ;;
esac
