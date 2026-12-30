<script setup lang="ts">
defineProps<{ filename?: string }>()
</script>

<template>
  <span class="image-picker" :title="filename">
    <span aria-hidden="true" class="picker-caption">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
        <path d="M12 16V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>
      </svg>
      <span>{{ filename || 'Escolher imagem' }}</span>
    </span>
    <slot />
  </span>
</template>

<style scoped>
.image-picker {
  display:block;position:relative;min-width:0;margin-top:7px;border:1px dashed #8766ac;
  border-radius:8px;background:#2d203c;color:#ddc2ff;font-size:12px;font-weight:600;
}
.picker-caption { display:flex;align-items:center;justify-content:center;gap:8px;padding:10px }
.picker-caption svg { flex:none }
.picker-caption span { white-space:nowrap;overflow:hidden;text-overflow:ellipsis }
.image-picker:hover { background:#3e2a54;border-color:#c39bf4 }
.image-picker:focus-within { outline:2px solid var(--ring);outline-offset:2px }
.image-picker:has(input:disabled) { opacity:.55 }
.image-picker :slotted(input[type=file]) {
  position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;opacity:0;cursor:pointer;
}
</style>
