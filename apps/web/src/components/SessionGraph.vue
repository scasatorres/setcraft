<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CURVE, curve } from '../curve'
import { phaseColor } from '../phases'
import { useToastsStore } from '../stores/toasts'

/**
 * The whole set drawn: energy, BPM and what is worth a look, with the open phase lit. It is gone
 * along with the pointer or the arrows, and opens the song.
 */
const props = defineProps<{
  /** As last read: a move not saved yet changes nothing here. */
  phases: SetDetail['phases']
  bpm: number
  /** The open phase. */
  lit: number
  /** A track is held: the title waits for the drop. */
  held: boolean
  /** The song whose detail is open. */
  openId: string | null
}>()

const emit = defineEmits<{ open: [id: string]; close: [] }>()

const { t } = useI18n()
const toasts = useToastsStore()
const lineId = useId()

const drawn = computed(() => curve(props.phases, props.bpm))

const columns = computed(() => props.phases.flatMap((phase, index) => phase.entries.map((entry) => ({ entry, phase: phase.key, index }))))
const axis = computed(() => props.phases.map((phase, index) => ({ key: phase.key, index, size: phase.entries.length })).filter((phase) => phase.size))
const litKey = computed(() => props.phases[props.lit]!.key)

/** Where the lit phase is, from 0 to 1. */
const band = computed(() => {
  const from = columns.value.findIndex((column) => column.index === props.lit)
  if (from < 0) return null
  const size = props.phases[props.lit]!.entries.length
  return { from: from / columns.value.length, to: (from + size) / columns.value.length }
})

const percent = (value: number) => `${value * 100}%`

/** What marks a track without energy, in the drawing and in its legend. */
const stripes = 'bg-[repeating-linear-gradient(135deg,var(--ink)_0_1px,transparent_1px_4px)]'

// What the title says. While a track is held it stays as it was.
const titled = ref(props.lit)
watch(
  () => [props.lit, props.held] as const,
  ([lit, held]) => {
    if (!held) titled.value = lit
  },
)
const title = computed(() => {
  const phase = props.phases[titled.value]!
  const bpms = phase.entries.flatMap((e) => (e.type === 'track' && e.bpm !== null ? [Math.round(e.bpm)] : []))
  const range = bpms.length
    ? t('set.phaseCard.range', { from: Math.min(...bpms), to: Math.max(...bpms) })
    : t('set.phaseCard.unknown')
  return t('set.graph.phaseRange', { phase: t(`phases.${phase.key}`), range })
})

/** The same the drawing shows, in words. */
const description = computed(() => {
  const { energy, bpm, phases, warnings, gaps, noBpm, noEnergy } = drawn.value
  const byPhase = phases.map((phase) =>
    phase.energy === null
      ? t('set.curve.phaseUnknown', { phase: t(`phases.${phase.key}`) })
      : `${t(`phases.${phase.key}`)} ${phase.energy}`,
  )
  return [
    t('set.curve.label'),
    ...(energy
      ? [t('set.curve.energy', energy), t('set.curve.byPhase', { phases: byPhase.join(', ') })]
      : [t('set.curve.noEnergyAtAll')]),
    bpm ? t('set.curve.bpm', bpm) : t('set.curve.noBpmAtAll'),
    ...(warnings ? [t('set.withWarning', warnings)] : []),
    ...(gaps ? [t('set.curve.gaps', gaps)] : []),
    ...(noBpm ? [t('set.curve.noBpm', noBpm)] : []),
    ...(noEnergy ? [t('set.curve.noEnergy', noEnergy)] : []),
  ]
    .map((sentence) => `${sentence}.`)
    .join(' ')
})

// Going along it: what the pointer or the arrows are on, by the id of the entry.

const probe = ref<string | null>(null)
const indexOf = (id: string | null) => columns.value.findIndex((column) => column.entry.id === id)
/** Where the arrows go on from, kept after the tooltip is gone: the last one gone to or opened. */
const kept = ref<string | null>(null)
const focused = ref(false)
/** What is marked: the one looked at; else where the focused slider is, or the open song. */
const marked = computed(() => {
  const at = indexOf(probe.value)
  if (at >= 0) return at
  const from = focused.value ? indexOf(kept.value) : -1
  return from >= 0 ? from : indexOf(props.openId)
})
watch(
  () => props.openId,
  (id) => {
    if (id) kept.value = id
  },
  { immediate: true },
)
const now = computed(() => {
  const at = indexOf(probe.value)
  return at >= 0 ? at : Math.max(0, indexOf(kept.value))
})
const centre = (index: number) => (index + 0.5) / columns.value.length

function say(index: number) {
  const { entry, phase } = columns.value[index]!
  const at = t('set.graph.at', { n: index + 1, total: columns.value.length, phase: t(`phases.${phase}`) })
  if (entry.type === 'gap') return `${at}. ${t('set.graph.gap')}.`
  return [
    ...(entry.transition?.warnings.length ? [t('set.graph.warned')] : []),
    at,
    `${entry.title}, ${entry.artists.join(', ')}`,
    [
      entry.bpm === null ? t('set.graph.noBpm') : t('set.phaseCard.bpm', { bpm: Math.round(entry.bpm) }),
      entry.camelot ?? t('set.graph.noKey'),
      ...(entry.energy === null ? [t('set.graph.noEnergy')] : []),
    ].join(', '),
  ]
    .map((sentence) => `${sentence}.`)
    .join(' ')
}

const tip = computed(() => {
  const at = indexOf(probe.value)
  if (at < 0) return null
  const { entry } = columns.value[at]!
  const x = centre(at)
  // Towards the side with room for it.
  const style = x < 0.5 ? { left: percent(x) } : { right: percent(1 - x) }
  if (entry.type === 'gap') return { style, head: t('set.graph.gap'), text: '' }
  return {
    style,
    head: entry.bpm === null ? t('set.graph.noBpm') : t('set.phaseCard.bpm', { bpm: Math.round(entry.bpm) }),
    text: `${entry.camelot ?? '?'} · ${entry.title}`,
  }
})

function open(index: number) {
  const { id } = columns.value[index]!.entry
  kept.value = id
  emit('open', id)
}

function onKey(event: KeyboardEvent) {
  // With a modifier the key belongs to the browser.
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const last = columns.value.length - 1
  const next = {
    ArrowLeft: now.value - 1,
    ArrowDown: now.value - 1,
    ArrowRight: now.value + 1,
    ArrowUp: now.value + 1,
    Home: 0,
    End: last,
  }[event.key]
  if (next !== undefined) {
    event.preventDefault()
    probe.value = kept.value = columns.value[Math.min(last, Math.max(0, next))]!.entry.id
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    if (event.repeat) return
    const index = now.value
    probe.value = null
    open(index)
  } else if (event.key === 'Escape') {
    // A notification goes first: it listens further out.
    if (toasts.current || (!probe.value && !props.openId)) return
    event.preventDefault()
    probe.value = null
    if (props.openId) emit('close')
  }
}

let pressed = false

function under(event: PointerEvent) {
  const { left, width } = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return Math.min(columns.value.length - 1, Math.max(0, Math.floor(((event.clientX - left) / width) * columns.value.length || 0)))
}

/** A finger may wander a little off the graph and still be looking along it. */
function near(event: PointerEvent) {
  const { top, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return event.clientY > top - 40 && event.clientY < bottom + 40
}

function look(index: number | null) {
  probe.value = index === null ? null : columns.value[index]!.entry.id
}

function onDown(event: PointerEvent) {
  if (event.button) return
  pressed = true
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  look(under(event))
}

function onMove(event: PointerEvent) {
  if (pressed) look(near(event) ? under(event) : null)
  else if (event.pointerType === 'mouse') look(under(event))
}

function onUp(event: PointerEvent) {
  if (!pressed) return
  pressed = false
  if (!near(event)) return look(null)
  const index = under(event)
  look(event.pointerType === 'mouse' ? index : null)
  // Cancelling the touch leaves no one else to focus it.
  if (event.pointerType !== 'mouse') (event.currentTarget as HTMLElement).focus({ preventScroll: true })
  open(index)
}

/**
 * A tap is followed by a click where the finger was. Opening moves the page, so it would land on
 * whatever is there by then, such as a phase header that closes the song.
 */
function onTouchEnd(event: TouchEvent) {
  if (event.cancelable) event.preventDefault()
}

function onCancel() {
  pressed = false
  look(null)
}
</script>

<template>
  <figure class="glass-card gap-1! p-2! lg:p-3! max-lg:[@container(height<8rem)]:p-1!">
    <p class="flex flex-wrap items-baseline justify-between gap-x-2 leading-tight max-lg:[@container(height<8rem)]:hidden">
      <strong class="text-13 font-strong lg:text-17">{{ t('set.graph.title') }}</strong>
      <span data-graph-title class="text-12 text-muted tabular-nums lg:text-13">{{ title }}</span>
    </p>

    <div
      v-if="columns.length"
      class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 max-lg:min-h-0 max-lg:flex-1 max-lg:grid-rows-[minmax(0,1fr)_auto_auto] fit:min-h-0 fit:flex-1 fit:grid-rows-[minmax(0,1fr)_auto_auto]"
    >
      <div class="relative h-32 max-lg:h-auto max-lg:min-h-0 fit:h-auto fit:min-h-0">
        <div
          v-if="band"
          data-graph-band
          aria-hidden="true"
          class="absolute inset-y-0 rounded-lg bg-soft"
          :style="{ left: percent(band.from), width: percent(band.to - band.from) }"
        />
        <!-- A track without energy: striped, on top of its dashed box. -->
        <span
          v-for="box in drawn.boxes.filter((item) => item.kind === 'noEnergy')"
          :key="box.position"
          data-curve="striped"
          aria-hidden="true"
          class="absolute"
          :class="[stripes, phases[lit]!.key !== box.phase && 'opacity-20']"
          :style="{
            left: percent(box.x / CURVE.width),
            width: percent(box.width / CURVE.width),
            top: percent(box.y / CURVE.height),
            height: percent(box.height / CURVE.height),
          }"
        />
        <svg
          :viewBox="`0 0 ${CURVE.width} ${CURVE.height}`"
          preserveAspectRatio="none"
          role="img"
          :aria-label="description"
          class="absolute inset-0 block size-full overflow-visible"
        >
          <!-- The line is faint outside the lit phase. -->
          <linearGradient :id="lineId" gradientUnits="userSpaceOnUse" x1="0" y1="0" :x2="CURVE.width" y2="0">
            <template v-if="band">
              <stop offset="0" class="[stop-color:var(--ink)]" stop-opacity=".3" />
              <stop :offset="band.from" class="[stop-color:var(--ink)]" stop-opacity=".3" />
              <stop :offset="band.from" class="[stop-color:var(--ink)]" />
              <stop :offset="band.to" class="[stop-color:var(--ink)]" />
              <stop :offset="band.to" class="[stop-color:var(--ink)]" stop-opacity=".3" />
            </template>
            <stop v-else offset="0" class="[stop-color:var(--ink)]" />
          </linearGradient>
          <rect
            v-for="bar in drawn.bars"
            :key="bar.position"
            data-curve="bar"
            :class="phaseColor[bar.phase].svg"
            :opacity="bar.phase === litKey ? 1 : 0.2"
            :x="bar.x"
            :y="bar.y"
            :width="bar.width"
            :height="bar.height"
          />
          <rect
            v-for="box in drawn.boxes"
            :key="box.position"
            data-curve="box"
            :data-kind="box.kind"
            class="fill-none stroke-muted"
            stroke-width="2"
            stroke-dasharray="3 3"
            vector-effect="non-scaling-stroke"
            :x="box.x"
            :y="box.y"
            :width="box.width"
            :height="box.height"
          />
          <g class="[filter:drop-shadow(0_0_1.5px_var(--surface))_drop-shadow(0_0_1px_var(--surface))]">
            <polyline
              v-for="points in drawn.lines"
              :key="points"
              class="fill-none"
              :stroke="`url(#${lineId})`"
              stroke-width="3"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
              :points="points"
            />
          </g>
        </svg>
        <template v-if="marked >= 0">
          <span
            data-graph-cursor
            aria-hidden="true"
            class="absolute inset-y-0 -ml-px w-0.5 bg-ink opacity-55"
            :style="{ left: percent(centre(marked)) }"
          />
          <span
            v-if="drawn.dots[marked] != null"
            aria-hidden="true"
            class="absolute -mt-1.5 -ml-1.5 size-3 rounded-full border-3 border-ink bg-surface"
            :style="{ left: percent(centre(marked)), top: percent(drawn.dots[marked]! / CURVE.height) }"
          />
        </template>
        <!-- Over the drawing, which keeps its words for whoever cannot see it. -->
        <div
          role="slider"
          tabindex="0"
          class="absolute inset-0 cursor-crosshair touch-pan-y rounded-sm select-none [-webkit-touch-callout:none]"
          :aria-label="t('set.graph.label')"
          aria-valuemin="1"
          :aria-valuemax="columns.length"
          :aria-valuenow="now + 1"
          :aria-valuetext="say(now)"
          @keydown="onKey"
          @pointerdown="onDown"
          @pointermove="onMove"
          @pointerup="onUp"
          @pointercancel="onCancel"
          @touchend="onTouchEnd"
          @pointerleave="pressed || look(null)"
          @focus="focused = true"
          @blur="focused = false; look(null)"
        />
        <!-- On a phone it hangs below: a finger would cover it. -->
        <p
          v-if="tip"
          data-graph-tip
          aria-hidden="true"
          class="pointer-events-none absolute z-2 flex max-w-1/2 flex-col rounded-lg bg-solid px-2.5 py-1 leading-tight text-on-solid wrap-anywhere max-lg:top-full lg:top-0"
          :style="tip.style"
        >
          <strong class="text-17 font-heavy tabular-nums">{{ tip.head }}</strong>
          <span class="text-12">{{ tip.text }}</span>
        </p>
      </div>
      <div aria-hidden="true" class="flex min-h-0 flex-col justify-between overflow-hidden text-right text-11 text-muted tabular-nums max-lg:[@container(height<8rem)]:invisible">
        <span>{{ bpm + drawn.range }}</span>
        <span>{{ bpm }} BPM</span>
        <span>{{ bpm - drawn.range }}</span>
      </div>

      <!-- Told apart by sign and shape: "!" in a circle, "?" in a square. -->
      <div aria-hidden="true" class="mt-0.5 grid h-3 auto-cols-[minmax(0,1fr)] grid-flow-col text-11 leading-none font-heavy">
        <span
          v-for="(item, index) in drawn.marks"
          :key="item.position"
          data-curve="mark"
          class="flex min-w-0 justify-center px-[0.25px]"
          :class="columns[index]!.index !== lit && 'opacity-50'"
        >
          <span
            v-if="item.mark"
            :data-shape="item.mark === '!' ? 'circle' : 'square'"
            class="flex h-3 w-full max-w-3 justify-center"
            :class="item.mark === '!' ? 'rounded-full bg-warn text-on-warn' : 'rounded-[2px] border border-line text-ink'"
          >
            <!-- Narrowed to its column, not shrunk: in a long set a column is a few pixels. -->
            <svg viewBox="0 0 8 12" preserveAspectRatio="none" class="h-full w-full max-w-2 fill-current">
              <text x="4" y="10" text-anchor="middle">{{ item.mark }}</text>
            </svg>
          </span>
        </span>
      </div>
      <span />

      <!-- The last name may be wider than its phase: it spills to the left and reads whole. -->
      <div aria-hidden="true" data-graph-axis class="mt-0.5 flex gap-0.5 max-lg:[@container(height<8rem)]:hidden">
        <span
          v-for="phase in axis"
          :key="phase.key"
          :data-on="phase.index === lit || undefined"
          class="min-w-0 basis-0 overflow-hidden pt-0.5 text-center text-11 leading-tight whitespace-nowrap last:flex last:justify-end last:overflow-visible"
          :class="
            phase.index === lit
              ? 'border-t-6 border-ink font-heavy text-ink'
              : [phaseColor[phase.key].border, 'border-t-3 font-strong text-muted']
          "
          :style="{ flexGrow: phase.size }"
        >
          {{ t(`shortPhases.${phase.key}`) }}
        </span>
      </div>
    </div>

    <figcaption class="max-lg:[@container(height<14rem)]:hidden flex flex-wrap gap-x-4 gap-y-0.5 text-11 leading-tight text-muted lg:text-12">
      <span>{{ t('set.curve.bars') }}</span>
      <span>{{ t('set.curve.line') }}</span>
      <span>{{ t('set.curve.warningMark') }}</span>
      <span>{{ t('set.curve.gapMark') }}</span>
      <span class="flex items-center gap-1">
        <span aria-hidden="true" data-legend="striped" class="size-3 border border-dashed border-muted" :class="stripes" />
        {{ t('set.curve.stripeMark') }}
      </span>
    </figcaption>
  </figure>
</template>
