import type { ProfileId } from '@setcraft/shared'

export interface ReferenceArtist {
  /** Spotify ID: names repeat. The name is only for reading. */
  id: string
  name: string
}

/** Where the candidates of each profile come from. */
export const referenceArtists: Record<ProfileId, ReferenceArtist[]> = {
  house: [
    { id: '2WBJQGf1bT1kxuoqziH5g4', name: 'Purple Disco Machine' },
    { id: '7nqpEU6DCHkNtK1bYsyS3W', name: 'Kerri Chandler' },
    { id: '6pJY5At9SiMpAOBrw9YosS', name: 'Folamour' },
    { id: '205i7E8fNVfojowcQSfK9m', name: 'Dom Dolla' },
    { id: '61lyPtntblHJvA7FMMhi7E', name: 'Duke Dumont' },
    { id: '1VJ0briNOlXRtJUAzoUJdt', name: 'FISHER' },
    { id: '5Igpc9iLZ3YGtKeYfSrrOE', name: 'Chris Lake' },
    { id: '7kNqXtgeIwFtelmRjWv205', name: 'John Summit' },
    { id: '4E0HD2PMY8kQJIjlShrLUS', name: 'PAWSA' },
    { id: '4cvdQRyHmkSQSakUrW2oxv', name: 'Michael Bibi' },
    { id: '7MdlXmq2HViAJWo9cf30sR', name: 'Cloonee' },
    { id: '0w1sbtZVQoK6GzV4A4OkCv', name: 'Mau P' },
  ],
  techno: [
    { id: '1lJhME1ZpzsEa5M0wW6Mso', name: 'Charlotte de Witte' },
    { id: '5Ho1vKl1Uz8bJlk4vbmvmf', name: 'Amelie Lens' },
    { id: '1btv9qmIpbp7q1ixCYNdHu', name: 'Adam Beyer' },
    { id: '1u7DsNFbakULvxnDGtMm90', name: 'Enrico Sangiuliano' },
    { id: '0KqSULB80ft2H3aFg6kJmN', name: 'I Hate Models' },
    { id: '50ZyjIaVHOy5Xt7FLJ7RZl', name: 'Sam Paganini' },
    { id: '21A7bhIL1m6CNZn8y57PIZ', name: 'Reinier Zonneveld' },
    { id: '144HzhpLjcR9k37w5Ico9B', name: 'Deborah De Luca' },
    { id: '3wkaDi2HJV3eCaBJ4iH6om', name: 'ANNA' },
    { id: '2ZvIFwl0BuQgHqWvDE80hC', name: 'Kobosil' },
    { id: '1vJHfCreWAS46V8RZ67ojo', name: 'Ben Klock' },
    { id: '3fI3Z6NnYoeSQjcqPQDbM4', name: 'Len Faki' },
  ],
}
