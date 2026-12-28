<script setup lang="ts">
import type { Scene } from '../tabletop/types'

const level = defineModel<Scene['ambient_light']>({ required: true })
defineProps<{ disabled: boolean }>()
const options = [
  { id: 'bright', label: 'Luz plena', hint: 'Todos os tokens com visão usam o alcance “Sob luz intensa” em todo o mapa.' },
  { id: 'dim', label: 'Luz baixa', hint: 'Cada token usa o alcance “Sob luz fraca”. Perto de uma luz intensa, usa o alcance de luz plena.' },
  { id: 'dark', label: 'Escuridão', hint: 'Sem iluminação, vale apenas o alcance “Na escuridão”. Fontes de luz revelam áreas conforme a intensidade.' },
] as const
</script>

<template>
  <fieldset class="scene-lighting" :disabled="disabled">
    <legend>Iluminação ambiente</legend>
    <label v-for="option in options" :key="option.id" :class="{ active: level === option.id }">
      <input v-model="level" type="radio" name="ambient-light" :value="option.id" :aria-label="option.label">
      <span>{{ option.label }}</span>
    </label>
    <p>{{ options.find(option => option.id === level)?.hint }}</p>
  </fieldset>
</template>

<style scoped>
.scene-lighting { display:flex;flex-wrap:wrap;gap:6px;min-width:0;border:1px solid #59436a;border-radius:10px;padding:10px 12px;margin:14px 0 }
.scene-lighting legend { padding:0 6px;color:#e2cafa;font-size:13px }
.scene-lighting label { display:flex;flex:1 0 auto;align-items:center;justify-content:center;gap:6px;margin:0;padding:9px;border-radius:7px;background:#231a30;cursor:pointer;font-size:12px }
.scene-lighting label.active { background:#47315e;box-shadow:inset 0 0 0 1px #bc96e3;color:white }
.scene-lighting input[type=radio] { width:14px;height:14px;margin:0;accent-color:#c7a1ee }
.scene-lighting p { flex-basis:100%;margin:4px 0 0;color:#d8c9e6;font-size:12px;line-height:1.5 }
</style>
