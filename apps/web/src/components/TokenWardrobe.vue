<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Character, ChangeWardrobe } from '../tabletop/types'

const props = defineProps<{ character: Character; busy: boolean; change: ChangeWardrobe }>()
const items = computed(() => props.character.wardrobe ?? [])
const selected = ref('')
const choice = computed(() => items.value.find(item => item.name === selected.value))
const primary = computed(() => !!choice.value && choice.value === items.value[0])
const confirming = ref(false)
const message = ref('')

function pick(name = '') {
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.accept = 'image/png,image/jpeg,image/webp'
  picker.onchange = () => {
    const file = picker.files?.[0]
    if (file) void change(name ? 'replace' : 'add', name, file)
  }
  picker.click()
}

async function change(action: 'add' | 'equip' | 'replace' | 'remove', name: string, file?: File) {
  if (props.busy) return
  const data = new FormData()
  data.set('action', action)
  if (name) data.set('name', name)
  if (file) data.set('image', file)
  const index = name ? items.value.findIndex(item => item.name === name) : items.value.length
  message.value = ''
  if (!await props.change(props.character.id, data)) return
  confirming.value = false
  selected.value = action === 'add' || action === 'replace' ? items.value[index]?.name ?? '' : ''
  message.value = { add: 'Imagem adicionada.', equip: 'Imagem definida em todos os mapas.',
    replace: 'Imagem substituída.', remove: 'Imagem excluída.' }[action]
}
</script>

<template>
  <fieldset class="wardrobe" :disabled="busy">
    <legend>Guarda-roupa</legend>
    <div class="heading">
      <span>{{ Math.max(0, items.length - 1) }} de 9 imagens extras</span>
      <button type="button" class="add" :disabled="items.length >= 10" @click="pick()">+ Adicionar imagem</button>
    </div>
    <p>PNG, JPEG ou WebP de até 10 MB. As alterações aqui são salvas imediatamente.</p>
    <div v-if="items.length" class="gallery">
      <button v-for="(item,index) in items" :key="item.name" type="button" :aria-pressed="selected === item.name"
        :aria-label="'Selecionar imagem ' + (index + 1)" @click="selected = item.name; confirming = false; message = ''">
        <img :src="item.url" alt="">
        <small v-if="index === 0 || item.url === character.token_url">{{ index === 0 ? 'Principal' : '' }}{{ item.url === character.token_url ? (index === 0 ? ' · Em uso' : 'Em uso') : '' }}</small>
        <span v-if="selected === item.name" aria-hidden="true">✓</span>
      </button>
    </div>
    <p v-if="items.length && !choice">Selecione uma imagem para usar ou substituir. Só imagens extras podem ser excluídas.</p>
    <template v-if="choice">
      <template v-if="confirming && !primary">
        <p>Excluir a imagem selecionada do guarda-roupa?</p>
        <div class="actions">
          <button type="button" @click="confirming = false">Voltar</button>
          <button type="button" class="delete" @click="change('remove', choice.name)">Confirmar exclusão</button>
        </div>
      </template>
      <template v-else>
        <p v-if="primary">Substituir a principal também atualiza o token em todos os mapas.</p>
        <p v-else-if="choice.url === character.token_url">Ao excluir a imagem em uso, o token volta para a principal.</p>
        <p v-else>A troca vale em todos os mapas.</p>
        <div class="actions">
          <button v-if="choice.url !== character.token_url" type="button" class="equip" @click="change('equip', choice.name)">Definir imagem</button>
          <button type="button" @click="pick(choice.name)">Substituir</button>
          <button v-if="!primary" type="button" class="delete" @click="confirming = true">Excluir</button>
        </div>
      </template>
    </template>
    <p v-if="message" role="status">{{ message }}</p>
  </fieldset>
</template>

<style scoped>
.wardrobe { margin:16px 0 0;min-width:0;border:1px solid #58406d;border-radius:10px;padding:10px 12px 12px }
legend { color:#e3c6ff;padding:0 6px;font-weight:600 }
.heading,.actions { display:flex;align-items:center;gap:8px;flex-wrap:wrap }
.heading { justify-content:space-between;font-size:13px }
button { background:#38294a;color:#f1e6ff;border:1px solid #674f80;border-radius:7px;padding:8px 10px;font:inherit;font-size:13px;cursor:pointer }
button:disabled { opacity:.5;cursor:default }
button:not(:disabled):hover,button:focus-visible { border-color:#dab5ff }
.gallery { display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px }
.gallery button { position:relative;background:#17111e;padding:5px;border-width:2px }
.gallery img { display:block;width:100%;height:clamp(60px,10vh,96px);object-fit:contain }
.gallery button[aria-pressed=true] { border-color:#c89aff;background:#342147 }
.gallery small { display:block;color:#dfc6ff;font-size:11px;line-height:1.3;margin-top:4px }
.gallery span { position:absolute;right:4px;top:4px;background:#cbadff;color:#21162f;border-radius:50%;width:20px;line-height:20px }
.actions button { flex:auto }
.equip { background:#7543a4;border-color:#a879da;font-weight:600 }
.delete { color:#ffb9c4 }
p { font-size:12px;line-height:1.45;color:#cbb7db;margin:9px 0 }
p[role=status] { color:#95e7cf;margin-bottom:0 }
</style>
