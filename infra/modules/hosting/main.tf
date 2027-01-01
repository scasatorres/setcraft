# Web and API on Vercel. scripts/build-vercel.mjs says how they are built.
terraform {
  required_providers {
    vercel = {
      source = "vercel/vercel"
    }
  }
}

variable "name" {
  type = string
}

variable "github_repository" {
  type = string
}

variable "function_region" {
  type = string
}

variable "database_url" {
  type      = string
  sensitive = true
  ephemeral = true
}

variable "database_url_version" {
  type = number
}

variable "spotify_client_id" {
  type = string
}

variable "owner_spotify_id" {
  type      = string
  sensitive = true
}

variable "app_secret" {
  type      = string
  sensitive = true
  ephemeral = true
}

variable "app_secret_version" {
  type = number
}

variable "cron_secret" {
  type      = string
  sensitive = true
  ephemeral = true
}

variable "public_url" {
  type = string
}

resource "vercel_project" "this" {
  name         = var.name
  node_version = "24.x"

  # The API reads VERCEL to know it can trust the client address of the proxy.
  automatically_expose_system_environment_variables = true

  git_repository = {
    type              = "github"
    repo              = var.github_repository
    production_branch = "main"
  }

  # Previews and per-deployment URLs ask for a Vercel login; production stays open.
  vercel_authentication = {
    deployment_type = "standard_protection_new"
  }

  resource_config = {
    function_default_regions = [var.function_region]
  }
}

# One rule is all the free plan allows. Replaces whatever the panel holds, and
# counts per address in each region.
resource "vercel_firewall_config" "this" {
  project_id = vercel_project.this.id

  rules {
    rule {
      name = "Limit API requests per address"
      condition_group = [{
        conditions = [{
          type = "path"
          op   = "re"
          # Any case: Vercel routes /API to the function too.
          value = "^/[aA][pP][iI](/|$)"
        }]
      }]
      action = {
        action = "rate_limit"
        rate_limit = {
          algo   = "fixed_window"
          window = 60
          limit  = 100
          keys   = ["ip"]
          action = "rate_limit"
        }
      }
    }
  }
}

resource "vercel_project_environment_variable" "database_url" {
  project_id = vercel_project.this.id
  key        = "DATABASE_URL"
  # Write-only: never in the state. Only sent again when the version changes.
  value_wo         = var.database_url
  value_wo_version = var.database_url_version
  target           = ["production"]
  sensitive        = true
}

# Makes Vercel use the pnpm version of package.json.
resource "vercel_project_environment_variable" "corepack" {
  project_id = vercel_project.this.id
  key        = "ENABLE_EXPERIMENTAL_COREPACK"
  value      = "1"
  target     = ["production", "preview"]
  sensitive  = false
}

resource "vercel_project_environment_variable" "spotify_client_id" {
  count = var.spotify_client_id == "" ? 0 : 1

  project_id = vercel_project.this.id
  key        = "SPOTIFY_CLIENT_ID"
  value      = var.spotify_client_id
  target     = ["production"]
  sensitive  = false
}

resource "vercel_project_environment_variable" "app_secret" {
  project_id       = vercel_project.this.id
  key              = "APP_SECRET"
  value_wo         = var.app_secret
  value_wo_version = var.app_secret_version
  target           = ["production"]
  sensitive        = true
}

resource "vercel_project_environment_variable" "cron_secret" {
  project_id = vercel_project.this.id
  key        = "CRON_SECRET"
  value_wo   = var.cron_secret
  # Raise it to send a new one.
  value_wo_version = 1
  target           = ["production"]
  sensitive        = true
}

resource "vercel_project_environment_variable" "owner_spotify_id" {
  count = var.owner_spotify_id == "" ? 0 : 1

  project_id = vercel_project.this.id
  key        = "OWNER_SPOTIFY_ID"
  value      = var.owner_spotify_id
  target     = ["production"]
  sensitive  = true
}

resource "vercel_project_environment_variable" "public_url" {
  count = var.public_url == "" ? 0 : 1

  project_id = vercel_project.this.id
  key        = "PUBLIC_URL"
  value      = var.public_url
  target     = ["production"]
  sensitive  = false
}

output "project_id" {
  value = vercel_project.this.id
}

output "team_id" {
  value = vercel_project.this.team_id
}
