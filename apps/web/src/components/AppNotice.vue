<script setup lang="ts">
const props = defineProps<{ kind: 'error' | 'warning' | 'success'; title: string; text: string }>()

// A message that is part of the page and stays; what has just happened goes in `AppToast`.
const styles = {
  error: { box: 'border-l-danger', title: 'text-danger', role: 'alert' },
  warning: { box: 'border-l-ink', title: 'self-start rounded-full bg-warn px-2 text-on-warn', role: 'status' },
  success: { box: 'border-l-ink', title: '', role: 'status' },
}
</script>

<template>
  <div class="flex flex-col gap-2 rounded-row border border-l-3 border-hair bg-surface px-4 py-3 wrap-anywhere" :class="styles[props.kind].box" :role="styles[props.kind].role">
    <strong :class="styles[props.kind].title">{{ title }}</strong>
    <p>{{ text }}</p>
    <slot />
  </div>
</template>
