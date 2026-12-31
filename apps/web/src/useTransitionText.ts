// What a transition says, in a line between rows or in the detail of a track.
import type { Transition } from '@setcraft/shared'
import { useI18n } from 'vue-i18n'

export function useTransitionText() {
  const { t, locale } = useI18n()

  const signed = (percent: number) =>
    new Intl.NumberFormat(locale.value, {
      style: 'percent',
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
      signDisplay: 'exceptZero',
    }).format(percent / 100)

  const full = ({ percent, from, to, warnings }: Transition) => {
    const parts = warnings.map((warning) => t(`set.warnings.${warning}`))
    if (percent === null) return [t('set.unchecked'), ...parts].join('. ')
    const change = t(from && to ? 'set.change' : 'set.changeBpm', {
      percent: signed(percent),
      ideal: warnings.includes('bpm') ? ` ${t('set.ideal')}` : '',
      from,
      to,
    })
    return parts.length ? `${parts.join('. ')}: ${change}` : change
  }

  /** The change of BPM alone, for a row. Null when it could not be checked. */
  return Object.assign(full, { short: ({ percent }: Pick<Transition, 'percent'>) => (percent === null ? null : signed(percent)) })
}
