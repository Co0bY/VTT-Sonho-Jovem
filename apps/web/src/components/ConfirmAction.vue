<script setup lang="ts">
import { shallowRef, useId } from 'vue'

type Action = { title: string; description: string; label: string; run: () => void }
const pending = shallowRef<Action>()
const titleId = useId()
const descriptionId = useId()

function ask(action: Action) {
  pending.value = action
}
function accept() {
  const action = pending.value
  pending.value = undefined
  action?.run()
}
defineExpose({ ask })
</script>

<template>
  <q-dialog :model-value="!!pending" :aria-labelledby="titleId" :aria-describedby="descriptionId"
    @update:model-value="pending = undefined">
    <q-card v-if="pending" class="modal confirmation">
      <q-card-section>
        <h2 :id="titleId">{{ pending.title }}</h2>
        <p :id="descriptionId">{{ pending.description }}</p>
        <div class="modal-actions">
          <button type="button" autofocus @click="pending = undefined">Cancelar</button>
          <button type="button" class="destructive" @click="accept">{{ pending.label }}</button>
        </div>
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<style scoped>
.confirmation h2 { margin-top:0; font-size:21px; line-height:1.3 }
.confirmation p { color:#c9bdd6 }
.modal-actions { flex-wrap:wrap; gap:10px }
.modal-actions button { padding:10px 16px; font-size:13px; font-weight:600 }
.destructive { border-color:#ffafc1; background:#ef90a8; color:#32111e }
</style>
