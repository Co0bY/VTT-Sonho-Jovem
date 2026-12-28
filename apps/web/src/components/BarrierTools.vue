<script setup lang="ts">
import { closedOutline } from '../../../api/src/barrier-geometry'
import { shapes, brushes, kindNames, type Barrier, type WallOptions, type WallAction } from '../tabletop/barriers'
const settings = defineModel<WallOptions>({ required: true })
const props = defineProps<{ selected?: Barrier | undefined; canUndo: boolean; busy: boolean; square: boolean }>()
const emit = defineEmits<{ undo: []; close: []; change: [action: WallAction]; clear: [] }>()
function update() {
  if (!props.selected) return
  emit('change', { action: 'edit', id: props.selected.id, barrier: { ...props.selected, ...settings.value } })
}
</script>

<template>
  <section class="wall-tools">
    <div class="eyebrow">MAPA · CAMADA FUNDO</div>
    <h2>Paredes e aberturas</h2>
    <fieldset :disabled="busy">
      <legend>Ferramenta</legend>
      <div class="choices">
        <button v-for="(label,key) in brushes" :key="key" :aria-pressed="settings.brush === key"
          @click="settings.brush = key; emit('clear')">{{ label }}</button>
        <button class="undo" title="Desfazer a última alteração (Ctrl+Z)" :disabled="!canUndo" @click="emit('undo')">↶ Desfazer · Ctrl+Z</button>
      </div>
      <h3>Formas geométricas</h3>
      <div class="choices shapes">
        <button v-for="([label,path],key) in shapes" :key="key" :aria-pressed="settings.brush === key"
          @click="settings.brush = key; emit('clear')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="path"/></svg>{{ label }}
        </button>
      </div>
      <template v-if="settings.brush === 'eraser'">
        <label><input type="checkbox" v-model="settings.partial"> Apagar só um trecho da parede</label>
        <p>{{ settings.partial ? 'Arraste para abrir um vão da largura de uma célula. Portas e janelas são apagadas por inteiro.' : 'Clique ou arraste para apagar estruturas inteiras.' }} Esc cancela o gesto.</p>
      </template>
      <p v-else-if="settings.brush === 'edit'">Arraste a linha para mover. Na parede, arraste um ponto para esticar ou o meio para dobrar. Ctrl + clique na linha adiciona um ponto. Delete exclui.</p>
      <p v-else-if="settings.brush === 'line'">Aproxime o início ou o fim da linha de um ponto para encaixar. Ctrl mostra onde inserir um ponto na parede. Clique com Ctrl para criar.</p>
      <p v-else>Arraste no mapa para desenhar. Use o botão direito para mover a câmera.</p>
      <label v-if="square && settings.brush !== 'eraser'"><input type="checkbox" v-model="settings.snap"> Encaixar nos vértices do grid</label>
    </fieldset>
    <fieldset v-if="settings.brush !== 'eraser' && (settings.brush !== 'edit' || selected)" :disabled="busy">
      <legend>Estrutura</legend>
      <div class="choices">
        <button v-for="(label,key) in kindNames" :key="key" :aria-pressed="settings.kind === key"
          @click="settings.kind = key">{{ label }}</button>
      </div>
      <p v-if="settings.kind === 'wall'">Bloqueia visão e movimento.</p>
      <p v-else-if="settings.kind === 'door'">Gira 90° no sentido horário ao abrir. Comece o desenho pela dobradiça. Deixe um vão na parede.</p>
      <p v-else>Permite ver através do vidro. Só libera a passagem quando aberta.</p>
      <template v-if="settings.kind === 'wall' && (selected ? closedOutline(selected.points) : settings.brush in shapes || settings.brush === 'pencil')">
        <label><input v-model="settings.showInterior" type="checkbox"> Exibir o que tem dentro, mas não o que tem atrás</label>
        <p>Em um contorno fechado, a visão chega até a borda oposta. A passagem continua bloqueada.</p>
      </template>
      <label v-if="settings.kind !== 'wall'"><input v-model="settings.interactive" type="checkbox"> Permitida interação</label>
      <p v-if="settings.kind !== 'wall' && settings.interactive">Na camada Geral, o jogador pode clicar com um token a até 1,5 célula da abertura.</p>
      <label v-if="settings.kind === 'door'"><input v-model="settings.transparent" type="checkbox"> Permitir visão</label>
      <template v-if="selected">
        <button class="primary" @click="update">Salvar estrutura</button>
        <button v-if="selected.kind !== 'wall'" @click="emit('change',{action:'toggle',id:selected.id,open:selected.open})">{{ selected.open ? 'Fechar' : 'Abrir' }} {{ kindNames[selected.kind].toLowerCase() }}</button>
        <button class="remove" @click="emit('change',{action:'remove',id:selected.id})">Excluir estrutura</button>
      </template>
    </fieldset>
    <button @click="emit('close')">Concluir e voltar à camada Geral</button>
  </section>
</template>

<style scoped>
.wall-tools{padding:20px 16px;overflow:auto;color:#e6d9f9}
h2{font-size:18px;margin:6px 0 16px}
fieldset{border:1px solid #514061;border-radius:10px;margin:0 0 16px;padding:12px;min-width:0}
legend{padding:0 6px;color:#ceacf5}
.choices{display:grid;grid-template-columns:repeat(3,1fr);gap:5px}
button{background:#30243d;color:#ede3f7;border:1px solid #594469;padding:9px 3px;font-size:12px;border-radius:6px;width:100%;cursor:pointer}
button[aria-pressed=true],button.primary{background:#684892;border-color:#bf99ed;color:white}
fieldset>button{margin-top:10px}
.undo{grid-column:span 2}
h3{font-size:12px;color:#ceacf5;line-height:1.4;margin:14px 0 7px}
.shapes button{display:grid;justify-items:center;gap:5px}
.shapes svg{width:23px;height:23px;stroke:currentColor;stroke-width:1.6;fill:none;stroke-linejoin:round}
.shapes button[aria-pressed=true] svg{fill:#ffffff24}
button:hover:not(:disabled){border-color:#d5afff}
button:disabled{opacity:.45;cursor:default}
.remove{color:#ffb4bd}
p{font-size:12px;color:#c9b9d8;line-height:1.55;margin:12px 0}
label{display:flex;align-items:center;font-size:12px;gap:7px;margin:10px 0}
label input[type=checkbox]{width:15px;height:15px;margin:0;accent-color:#ba96e0}
</style>
