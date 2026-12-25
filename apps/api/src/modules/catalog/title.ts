const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/**
 * The same for every version of a song: without what goes in brackets, after a
 * spaced dash or with whom it features.
 */
export function titleKey(title: string) {
  const song = title
    .replace(/[([][^)\]]*[)\]]/g, ' ')
    .split(/\s[-–—]\s/)[0]!
    .replace(/\s(feat\.?|ft\.?|featuring)\s.*$/i, '')
  return plain(song) || plain(title) || title.trim().toLowerCase()
}
