terraform {
  # Ephemeral outputs and write-only arguments need 1.11 or later.
  required_version = ">= 1.17"

  # In its own Neon project, apart from the one it manages, with locking. The
  # connection string comes from PG_CONN_STR, never from this repository.
  backend "pg" {
    schema_name = "setcraft"
  }

  required_providers {
    neon = {
      source = "neondatabase/neon"
      # A beta: it is only installed when pinned exactly.
      version = "0.19.0-beta.5"
    }
    vercel = {
      source  = "vercel/vercel"
      version = "5.34.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "3.7.2"
    }
  }
}

# Both read their API key from the environment: NEON_API_KEY and VERCEL_API_TOKEN.
provider "neon" {}

provider "vercel" {
  team = var.vercel_team
}
