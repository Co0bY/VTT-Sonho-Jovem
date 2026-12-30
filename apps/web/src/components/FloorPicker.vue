<script setup lang="ts">
import { computed, ref } from 'vue'
import FilterSelect from './FilterSelect.vue'
import ConfirmAction from './ConfirmAction.vue'
import type { Scene } from '../tabletop/types'

const props = defineProps<{ scene: Scene; placing: boolean; destination?: number; editing: boolean; busy: boolean }>()
const emit = defineEmits<{ create: []; remove: [sceneId:string]; toggleStairs: []; choose: [floor: number]; upload: [file: File] }>()
const levels = computed(() => props.editing ? (props.scene.createdLevels ?? [1]) : props.scene.levels)
const options = computed(() => {
  const occupied = new Set(props.scene.levels)
  return levels.value.map(level => ({
    value: String(level),
    label: `Andar ${level}${props.editing && !occupied.has(level) ? ' · vazio' : ''}`,
  }))
})
const confirmation = ref<InstanceType<typeof ConfirmAction>>()
function confirmRemoval() {
  const {id, floor_number} = props.scene
  confirmation.value?.ask({
    title: `Excluir o andar ${floor_number}?`,
    description: 'O fundo, os objetos, as paredes, os tokens e as escadas ligadas a ele serão removidos. As fichas serão mantidas. Esta ação não pode ser desfeita.',
    label: 'Excluir andar',
    run: () => emit('remove', id),
  })
}
function pickImage() {
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.accept = 'image/png,image/jpeg,image/webp'
  picker.onchange = () => {
    const file = picker.files?.[0]
    if (file) emit('upload', file)
  }
  picker.click()
}
</script>

<template>
  <div v-if="editing || levels.length > 0" class="floor-picker">
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7">
      <path d="M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5"/>
    </svg>
    <FilterSelect compact aria-label="Andar em exibição" :options="options" :disabled="busy"
      :model-value="String(scene.floor_number)" @update:model-value="emit('choose', Number($event))" />
    <ConfirmAction ref="confirmation" />
    <button v-if="editing" type="button" :disabled="busy" @click="emit('create')">Criar andar</button>
    <button v-if="editing && scene.grid_type === 'square'" :aria-pressed="placing" :disabled="busy"
      title="Clique em um quadrado para ligar ao andar de cima ou em uma escada para remover"
      @click="emit('toggleStairs')">Escada</button>
    <span v-if="editing && placing" class="stair-help">
      {{ 'Clique para ligar ao andar ' + (scene.floor_number + 1) + ' ou remover uma escada' }}
    </span>
    <button v-if="!editing && destination" :disabled="busy" @click="emit('choose', destination)">
      {{ destination > scene.floor_number ? 'Subir' : 'Descer' }} para o {{ destination }}º
    </button>
    <button v-if="editing" type="button" :disabled="busy" title="Envie um PNG transparente para mostrar os andares inferiores" @click="pickImage">
      {{ scene.background_url ? 'Trocar fundo' : 'Adicionar fundo' }}
    </button>
    <button v-if="editing && scene.floor_number > 1" class="remove-floor" type="button"
      :disabled="busy" @click="confirmRemoval">Excluir andar</button>
  </div>
</template>

<style scoped>
.floor-picker { position:absolute;bottom:64px;right:16px;z-index:2;display:flex;flex-wrap:wrap;max-width:calc(100% - 32px);justify-content:flex-end;align-items:center;gap:6px;
  color:#dcc4ff;background:#231a30f5;border:1px solid #735893;border-radius:9px;padding:6px 8px;box-shadow:0 3px 12px #100b1840 }
.floor-picker .filter-select { width:132px; max-width:100%; font-size:12px }
.floor-picker button { font:inherit;font-size:12px;color:white;background:#352843;
  padding:6px;border-radius:5px;border:1px solid #604774;cursor:pointer }
.floor-picker button { background:#70469a }
.floor-picker button.remove-floor { color:#ffcecf;background:#4c2533;border-color:#965162 }
.floor-picker button:disabled { opacity:.6;cursor:wait }
.floor-picker button[aria-pressed=true] { background:#f6ce84;color:#261834 }
.stair-help { position:absolute;bottom:calc(100% + 5px);right:0;background:#231a30;padding:6px 10px;
  font-size:12px;border-radius:6px;width:max-content;max-width:80vw }
@media(max-width:600px){.floor-picker{right:6px;gap:3px;padding:4px}.floor-picker svg{display:none}}
</style>
