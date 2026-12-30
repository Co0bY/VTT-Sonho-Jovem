<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'

const props = defineProps<{
  busy: boolean
  launch: (expression: string, audience: 'all' | 'gm' | 'self') => Promise<number | undefined>
}>()
const id = useId()
const open = ref(false)
const audiences = [
  { id:'all', label:'Todos', hint:'Todos na mesa veem o resultado.' },
  { id:'gm', label:'GM', hint:'Só você e o mestre veem o resultado.' },
  { id:'self', label:'Secreto', hint:'Só você vê o resultado.' },
] as const
const audience = ref<(typeof audiences)[number]>(audiences[0])
const dice = [
  {label:'D4', faces:'4', path:'M12 2 2 20h20Z M12 2v12l10 6M12 14 2 20'},
  {label:'D6', faces:'6', path:'M3 7 12 2l9 5v10l-9 5-9-5Z M3 7l9 5 9-5M12 12v10'},
  {label:'D8', faces:'8', path:'M2 12 12 2l10 10-10 10Z M2 12h20M12 2 7 12l5 10 5-10Z'},
  {label:'D10', faces:'10', path:'M12 2 2 13l10 9 10-9Z M2 13l5-2 5 4 5-4 5 2M7 11l5-9 5 9M12 15v7'},
  {label:'D12', faces:'12', path:'M8 2h8l6 8-3 9-7 3-7-3-3-9Z M12 6l6 5-3 6H9l-3-6Z M8 2l4 4 4-4M2 10l4 1m12 0 4-1M9 17l-4 2m10-2 4 2'},
  {label:'D20', faces:'20', path:'M12 2 2 7v10l10 5 10-5V7Z M2 7h20L12 22Z M2 17h20L12 2Z'},
  {label:'D100', faces:'100', path:'M8 4 1 12l7 8 7-8Z M12 8l4-4 7 8-7 8-4-4M1 12h22'},
  {label:'Fudge', faces:'F', path:'M3 3h18v18H3Z M6 9h6m-3-3v6m3 4h6'},
]
const modes = [
  {id:'!', hint:'Explosão · um resultado máximo lança um dado extra.'},
  {id:'!!', hint:'Composta · soma os extras ao dado que explodiu.'},
  {id:'!p', hint:'Penetrante · subtrai 1 de cada dado extra.'},
]
const mode = ref('')
const sorted = ref(false)
const advanced = ref(false)
const count = ref(1), sides = ref(20), modifier = ref(0)
const result = ref('')
const output = ref<HTMLOutputElement>()
const hint = computed(() => modes.find(m => m.id === mode.value)?.hint)
async function roll(quantity: number, faces: string, bonus = 0) {
  if (props.busy) return
  const expression = `${quantity}d${faces}${mode.value}${sorted.value ? 's' : ''}${bonus > 0 ? '+' : ''}${bonus || ''}`
  const target = audience.value
  const total = await props.launch(expression,target.id)
  result.value = total === undefined ? 'Não foi possível rolar.' : `${target.label} · ${expression} = ${total}`
  await nextTick()
  output.value?.scrollIntoView({block:'nearest'})
}
</script>

<template>
  <button type="button" title="Lançador de dados" aria-label="Lançador de dados" :popovertarget="id" :class="{active:open}">
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path :d="dice[5]!.path"/></svg>
  </button>
  <Teleport to="body">
    <section :id="id" popover="auto" class="launcher" aria-label="Lançador de dados" @toggle="open = ($event as ToggleEvent).newState === 'open'">
      <header><strong>Lançador de dados</strong>
        <button type="button" :popovertarget="id" popovertargetaction="hide" aria-label="Fechar lançador">×</button>
      </header>
      <div class="audiences" role="group" aria-label="Quem recebe a rolagem">
        <button v-for="item in audiences" :key="item.id" :aria-pressed="audience.id === item.id"
          :title="item.hint" @click="audience = item">{{ item.label }}</button>
      </div>
      <p>{{ audience.hint }}</p>
      <div v-for="die in dice" :key="die.faces" class="die-row">
        <button v-for="n in 6" :key="n" :disabled="busy || (die.faces==='F' && !!mode)"
          :aria-label="`Rolar ${n} ${die.label}`" :title="`Rolar ${n} ${die.label}`" @click="roll(n,die.faces)">
          <template v-if="n===1">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path :d="die.path"/></svg>
            {{ die.label }}
          </template>
          <template v-else>{{ n }}</template>
        </button>
      </div>
      <footer>
        <button :aria-expanded="advanced" @click="advanced = !advanced">{{ advanced ? '−' : '+' }} Avançado</button>
        <button :aria-pressed="sorted" title="Ordenar resultados" aria-label="Ordenar resultados" @click="sorted = !sorted">↑↓</button>
        <button v-for="m in modes" :key="m.id" :aria-pressed="mode===m.id" :title="m.hint"
          @click="mode = mode === m.id ? '' : m.id">{{ m.id }}</button>
      </footer>
      <p v-if="hint">{{ hint }} Não se aplica a Fudge.</p>
      <form v-if="advanced" @submit.prevent="roll(count,String(sides),modifier)">
        <label>Dados<input v-model.number="count" type="number" required min="1" max="50"></label>
        <label>Faces<input v-model.number="sides" type="number" required min="2" max="1000"></label>
        <label>Bônus<input v-model.number="modifier" type="number" required min="-9999" max="9999"></label>
        <button class="primary" :disabled="busy">Rolar dados</button>
      </form>
      <output v-if="result" ref="output">{{ result }}</output>
    </section>
  </Teleport>
</template>

<style scoped>
.launcher {
  position:fixed;inset:90px auto auto 66px;margin:0;box-sizing:border-box;
  width:min(304px,100vw - 76px);max-height:calc(100dvh - 104px);overflow:auto;
  padding:10px 12px;background:#1c1726;color:#f6efff;border:1px solid #614678;
  border-radius:13px;box-shadow:0 14px 40px #09051088;font:13px/1.35 Inter,Arial,sans-serif;
}
header,footer,.audiences { display:flex;align-items:center;gap:4px }
header { justify-content:space-between;font-size:14px;margin-bottom:7px }
.launcher button { background:transparent;border:1px solid transparent;color:#e6d9f1;padding:5px 3px;min-height:30px;font-size:12px;font-weight:600 }
.launcher header button { font-size:20px;line-height:1;width:30px }
.audiences { border:1px solid #473753;padding:3px;background:#140f1a;border-radius:8px }
.audiences button { flex:1 }
.launcher button[aria-pressed=true] { background:#48315f;border-color:#9167bc;color:#f6eaff }
.launcher button:enabled:hover { background:#39274b;color:white }
.launcher button:focus-visible { outline-offset:-2px }
.launcher p { color:#c1afce;font-size:11px;margin:8px 3px }
.die-row { display:grid;grid-template-columns:minmax(68px,2.1fr) repeat(5,1fr) }
.die-row:nth-child(even) { background:#251d31;border-radius:7px }
.die-row button:first-child { display:flex;align-items:center;gap:5px }
.die-row svg,footer button:first-child { color:#cca6ff }
.die-row button+button { border-left-color:#b48deb20;border-radius:0 }
footer { margin-top:8px;border-top:1px solid #453453;padding-top:6px }
footer button { flex:1 }
footer button:first-child { flex:3;text-align:left }
form { display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:8px }
form label { margin:0 }
form input { padding:7px;margin-top:4px }
form .primary { grid-column:1/-1;background:#bc98ed;color:#251631 }
form .primary:enabled:hover { background:#caa7ff;color:#251631 }
output { display:block;margin-top:8px;padding:8px;text-align:center;background:#302341;color:#ebd5ff;border-radius:7px }
@media(max-width:650px) {
  .launcher { top:67px;left:50px;width:min(300px,100vw - 56px);max-height:calc(100dvh - 75px);padding:8px }
}
</style>
