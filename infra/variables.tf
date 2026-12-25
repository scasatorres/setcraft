# Set them with TF_VAR_<name> in the environment. API keys are not variables.

variable "project_name" {
  description = "Name of the Vercel and Neon projects, and of the vercel.app address."
  type        = string
  default     = "setcraft"
}

variable "github_repository" {
  description = "Repository Vercel deploys, as owner/name. Its main branch is production."
  type        = string
  default     = "scasatorres/setcraft"
}

variable "neon_region" {
  description = "Neon region: Frankfurt. Keep vercel_region next to it."
  type        = string
  default     = "aws-eu-central-1"
}

variable "vercel_region" {
  description = "Region of the Vercel functions: Frankfurt."
  type        = string
  default     = "fra1"
}

variable "neon_org_id" {
  description = "Neon organization, shown in its console settings."
  type        = string
  default     = null
}

variable "vercel_team" {
  description = "Vercel team slug or ID. Setting it avoids a bug of the provider."
  type        = string
  default     = null
}

variable "database_url_version" {
  description = "Raise it to send the database URL to Vercel again, such as after changing its password."
  type        = number
  default     = 2
}

variable "spotify_client_id" {
  description = "Client ID of the Spotify app (not a secret)."
  type        = string
  default     = ""
}

variable "owner_spotify_id" {
  description = "Spotify user ID of the owner, the only account that can sign in."
  type        = string
  default     = ""
  # The logs of the CI are public.
  sensitive = true
}

variable "app_secret_version" {
  description = "Raise it to send a new APP_SECRET to Vercel. Everyone has to sign in again."
  type        = number
  default     = 1
}

variable "production_domain" {
  description = "Address of production, such as name.vercel.app. PUBLIC_URL is only set with it."
  type        = string
  default     = null
}
