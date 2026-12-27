import type { Pool } from 'pg'
import { tokenPointVisible, type TokenVisibility } from './token-vision'
import type { SceneRow } from './scenes'

// One bit per sample. Keep the longest side at most 1024 samples.
export function reveal(explored: Buffer, width: number, height: number, step: number, view: TokenVisibility) {
  for (const sight of view.sight) {
    const radius = Math.max(sight.origin.radius, sight.dark.radius, sight.bright.radius, sight.dim.radius)
    const left = Math.max(0, Math.floor((sight.origin.x - radius) / step))
    const top = Math.max(0, Math.floor((sight.origin.y - radius) / step))
    const right = Math.min(width, Math.ceil((sight.origin.x + radius) / step))
    const bottom = Math.min(height, Math.ceil((sight.origin.y + radius) / step))
    const single = { ...view, sight: [sight] }
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const index = y * width + x
        const byte = index >> 3, bit = 1 << (index & 7)
        if (!(explored[byte] & bit) && tokenPointVisible({ x: (x + .5) * step, y: (y + .5) * step }, single)) {
          explored[byte] |= bit
        }
      }
    }
  }
}

export async function exploration(pool: Pool, scene: SceneRow, userId: string, view: TokenVisibility) {
  const step = Math.ceil(Math.max(scene.width, scene.height) / 1024)
  const width = Math.ceil(scene.width / step), height = Math.ceil(scene.height / step)
  const geometry = [scene.width, scene.height].join('x') + ':'
  const signature = geometry + JSON.stringify(view)
  const key = [scene.id, userId]
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`INSERT INTO tabletop_exploration(scene_id,user_id,signature,explored)
      VALUES($1,$2,'','') ON CONFLICT DO NOTHING`, key)
    const { rows: [row] } = await client.query(
      'SELECT signature,explored FROM tabletop_exploration WHERE scene_id=$1 AND user_id=$2 FOR UPDATE', key)
    const bits: Buffer = row.signature.startsWith(geometry) ? row.explored : Buffer.alloc(Math.ceil(width * height / 8))
    if (signature !== row.signature) {
      reveal(bits, width, height, step, view)
      await client.query('UPDATE tabletop_exploration SET signature=$3,explored=$4 WHERE scene_id=$1 AND user_id=$2',
        [...key, signature, bits])
    }
    await client.query('COMMIT')
    return { width, height, step, bits: bits.toString('base64') }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}
