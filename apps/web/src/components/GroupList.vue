<script setup lang="ts">
import { computed } from 'vue'
import type { Member } from '../tabletop/types'
const props = defineProps<{ members: Member[]; userId: string }>()
const online = computed(() => props.members.filter(m => m.online).length)
const ordered = computed(() => [...props.members].sort((a,b) => Number(b.online) - Number(a.online)))
</script>

<template>
  <p class="group-summary">{{ online }} de {{ members.length }} online na mesa</p>
  <ul class="member-list">
    <li v-for="member in ordered" :key="member.id">
      <span>{{ member.name.slice(0,1).toUpperCase() }}</span>
      <div><strong>{{ member.name }}{{ member.id === userId ? ' (você)' : '' }}</strong>
        <small>{{ member.role === 'mestre' ? 'Mestre da mesa' : 'Jogador' }}</small>
      </div>
      <small class="presence" :class="{ online: member.online }">{{ member.online ? 'Online' : 'Offline' }}</small>
    </li>
  </ul>
</template>

<style scoped>
.group-summary { color:#beabd6;font-size:12px;margin:8px 0 12px }
.member-list { list-style:none;padding:0;margin:0 }
.member-list li { display:flex;align-items:center;gap:10px;padding:12px 0;border-bottom:1px solid #443052;font-size:13px }
.member-list li>span { flex:none;display:grid;place-items:center;border-radius:50%;width:32px;height:32px;background:#48305e;border:1px solid #8666a3 }
.member-list div { min-width:0;overflow-wrap:anywhere }
.member-list small { display:block;color:#b9aacc;font-size:11px;margin-top:3px }
.member-list .presence { margin-left:auto;white-space:nowrap }
.presence::before { content:'';display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;background:currentColor }
.member-list .online { color:#81e3b8 }
</style>
