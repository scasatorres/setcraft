/** One thing that can be done with a set. */
export interface SetMenuItem {
  id: string
  label: string
  /** A line under the name. */
  hint?: string
  /** It is a link. */
  href?: string
  disabled?: boolean
  /** It goes to or comes from Spotify. */
  spotify?: boolean
  /** The one to do now. */
  main?: boolean
  /** It destroys: apart, at the end. */
  danger?: boolean
}
