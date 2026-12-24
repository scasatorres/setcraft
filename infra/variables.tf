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
  default     = 1
}

variable "spotify_client_id" {
  description = "Client ID of the Spotify app (not a secret). The app does not use it yet."
  type        = string
  default     = ""
}

variable "production_domain" {
  description = "Set it only if Vercel gave the project an address other than <project_name>.vercel.app."
  type        = string
  default     = null
}
