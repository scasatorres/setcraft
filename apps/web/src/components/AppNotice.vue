<script setup lang="ts">
const props = defineProps<{ kind: 'error' | 'warning' | 'success'; title: string; text: string }>()

const styles = {
  error: { box: 'border-down', title: 'text-down', role: 'alert' },
  warning: { box: 'border-warn', title: 'self-start rounded-full bg-warn px-2 text-on-warn', role: 'status' },
  success: { box: 'border-up', title: 'text-up', role: 'status' },
}
</script>

<template>
  <div class="flex flex-col gap-2 rounded-lg border border-l-4 bg-deck px-4 py-3 wrap-anywhere" :class="styles[props.kind].box" :role="styles[props.kind].role">
    <strong :class="styles[props.kind].title">{{ title }}</strong>
    <p>{{ text }}</p>
    <slot />
  </div>
</template>
