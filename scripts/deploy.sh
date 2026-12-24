#!/usr/bin/env bash
# What .github/workflows/deploy.yml runs, with the keys and settings in the
# environment: ./scripts/deploy.sh plan|apply|release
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

require_terraform_settings() {
  require TF_VAR_owner_spotify_id TF_VAR_spotify_client_id TF_VAR_project_name \
    TF_VAR_vercel_team TF_VAR_production_domain
}

# A saved plan holds secrets: it stays out of the repository and is deleted on exit.
new_plan_file() {
  PLAN_DIR=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/plan.XXXXXX") || die "No he podido crear la carpeta del plan."
  trap 'rm -rf "$PLAN_DIR"' EXIT
  PLAN_FILE="$PLAN_DIR/tfplan"
}

# plan_digest FILE: a hash of the addresses and actions of a saved plan, without
# any value. The JSON has secrets: it only goes through the pipe.
plan_digest() {
  local summary
  summary=$(tf show -json "$1" | jq -ecS 'if .format_version == null then error("no plan") else {
    resources: [.resource_changes[]?
      | {address, previous_address, deposed, actions: .change.actions}] | sort,
    outputs: ((.output_changes // {}) | map_values(.actions))
  } end') || return 1
  printf '%s' "$summary" | shasum -a 256 | cut -d' ' -f1
}

# GitHub creates a missing environment without any rule, and then the approval
# passes by itself.
require_reviewers() {
  local answer
  answer=$(printf 'header = "Authorization: Bearer %s"\n' "${GITHUB_TOKEN:-}" \
    | curl -K - -fsS --max-time 30 -H "Accept: application/vnd.github+json" \
      "${GITHUB_API_URL:-https://api.github.com}/repos/${GITHUB_REPOSITORY:-}/environments/infra-approval") \
    || die "No he podido consultar el entorno «infra-approval»: no aplico nada."
  printf '%s' "$answer" | jq -e 'any(.protection_rules[]?;
    .type == "required_reviewers" and (.reviewers | length) > 0)' >/dev/null \
    || die "El entorno «infra-approval» no exige revisores: no aplico nada. Ejecuta ./scripts/setup-wizard.sh."
}

# Tells the workflow whether there is anything to approve, and what.
plan_changes() {
  local status=0 changes=false digest
  require_terraform_settings
  terraform_init
  new_plan_file
  tf plan -input=false -detailed-exitcode -out="$PLAN_FILE" || status=$?
  case "$status" in
    0) ;;
    2) changes=true ;;
    *) die "Ha fallado «terraform plan»." ;;
  esac
  digest=$(plan_digest "$PLAN_FILE") || die "No he podido resumir el plan."
  printf 'changes=%s\ndigest=%s\n' "$changes" "$digest" >> "$GITHUB_OUTPUT"
}

# Applies the plan made here only if it does what the approved one did.
apply_changes() {
  local digest
  require_terraform_settings
  require_reviewers
  terraform_init
  new_plan_file
  tf plan -input=false -out="$PLAN_FILE" || die "Ha fallado «terraform plan»."
  digest=$(plan_digest "$PLAN_FILE") || die "No he podido resumir el plan."
  [[ "$digest" == "${PLAN_DIGEST:-}" ]] \
    || die "El plan ya no es el aprobado: no aplico nada. Lanza «Deploy» sobre main."
  tf apply -input=false "$PLAN_FILE" || die "Ha fallado «terraform apply»."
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

# Migrations first: if they fail, nothing is published.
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
export -n NEON_API_KEY VERCEL_API_TOKEN PG_CONN_STR TF_VAR_owner_spotify_id GITHUB_TOKEN
# The workflow sets every setting; an unset one is empty, which Terraform would take as its value.
for name in $(compgen -e TF_VAR_); do
  [[ -n "${!name}" ]] || unset "$name"
done
require NEON_API_KEY VERCEL_API_TOKEN PG_CONN_STR
mask_connection "$PG_CONN_STR"
require_tip

case "${1:-}" in
  plan) plan_changes ;;
  apply) apply_changes ;;
  release) release ;;
  *) die "Uso: ./scripts/deploy.sh plan|apply|release" ;;
esac
