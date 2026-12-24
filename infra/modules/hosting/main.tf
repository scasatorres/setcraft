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

resource "vercel_project" "this" {
  name         = var.name
  node_version = "24.x"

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
