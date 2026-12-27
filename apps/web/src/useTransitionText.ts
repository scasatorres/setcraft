// What a transition says, in a line between rows or in the detail of a track.
import type { Transition } from '@setcraft/shared'
import { useI18n } from 'vue-i18n'

export function useTransitionText() {
  const { t, locale } = useI18n()

  return ({ percent, from, to, warnings }: Transition) => {
    const parts = warnings.map((warning) => t(`set.warnings.${warning}`))
    if (percent === null) return [t('set.unchecked'), ...parts].join('. ')
    const change = t(from && to ? 'set.change' : 'set.changeBpm', {
      percent: new Intl.NumberFormat(locale.value, {
        style: 'percent',
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
        signDisplay: 'exceptZero',
      }).format(percent / 100),
      ideal: warnings.includes('bpm') ? ` ${t('set.ideal')}` : '',
      from,
      to,
    })
    return parts.length ? `${parts.join('. ')}: ${change}` : change
  }
}
