<script setup lang="ts">
import { computed } from 'vue'
import { movementRuler, type Camera, type Point } from '../tabletop/geometry'
import type { Scene } from '../tabletop/types'

const props = defineProps<{ start: Point; end: Point; scene: Scene; color: string; camera: Camera }>()
const route = computed(() => movementRuler(props.start, props.end, props.scene))
const tile = computed(() => {
  const half = props.scene.cell_size / 2
  if (props.scene.grid_type === 'square') return `M${-half} ${-half}h${2*half}v${2*half}h${-2*half}Z`
  const r = props.scene.cell_size / Math.sqrt(3)
  return `M0 ${-r}L${half} ${-r/2}V${r/2}L0 ${r}L${-half} ${r/2}V${-r/2}Z`
})
const label = computed(() => ({
  borderColor: props.color,
  left: `clamp(64px, ${props.camera.x + props.end.x * props.camera.scale}px, 100% - 64px)`,
  top: `clamp(6px, ${props.camera.y + props.end.y * props.camera.scale - 46}px, 100% - 34px)`,
}))
</script>

<template>
  <div class="movement-ruler">
    <svg width="100%" height="100%" aria-hidden="true">
      <g :transform="`translate(${camera.x} ${camera.y}) scale(${camera.scale})`">
        <path v-for="(cell,i) in route.cells" :key="i" :d="tile" :transform="`translate(${cell.x} ${cell.y})`"
          :fill="color" :fill-opacity="i ? .24 : .12" :stroke="color" stroke-opacity=".8" vector-effect="non-scaling-stroke" />
        <line :x1="start.x" :y1="start.y" :x2="end.x" :y2="end.y" stroke="#281b31" stroke-width="4" vector-effect="non-scaling-stroke" />
        <line :x1="start.x" :y1="start.y" :x2="end.x" :y2="end.y" :stroke="color" stroke-width="2" vector-effect="non-scaling-stroke" />
        <circle :cx="start.x" :cy="start.y" :r="4/camera.scale" :fill="color" stroke="#281b31" vector-effect="non-scaling-stroke" />
      </g>
    </svg>
    <output :style="label">{{ route.value.toLocaleString('pt-BR', { maximumFractionDigits: 6 }) }} {{ scene.distance_unit }}</output>
  </div>
</template>

<style scoped>
.movement-ruler { position:absolute;inset:0;pointer-events:none;overflow:hidden }
output { position:absolute;transform:translateX(-50%);padding:3px 9px;background:#24192f;color:#ffe1a0;
  border:1px solid #ebc17d;border-radius:8px;font-size:14px;font-weight:600;white-space:nowrap }
</style>
