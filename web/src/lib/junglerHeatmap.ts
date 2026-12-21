export type HeatmapSlice = 'all' | '2026'
export type HeatmapSide = 'all' | 'blue' | 'red'
export type HeatmapZoneShares = {
  top: number | null
  mid: number | null
  bot: number | null
  events: number
}

export type HeatmapObjectiveSide = {
  grub_herald: { takes: number; pct: number | null }
  drake: { takes: number; pct: number | null }
}

export type JunglerHeatmapSideData = {
  games_included: number
  kde_b64: string
  zone_shares: HeatmapZoneShares
  obj_side: HeatmapObjectiveSide
}

export type JunglerHeatmapTeam = {
  name: string
  slices: Partial<Record<HeatmapSlice, Partial<Record<HeatmapSide, JunglerHeatmapSideData>>>>
}

export type JunglerHeatmapDataset = {
  schema_version?: number
  meta: {
    grid: { width: number; height: number; source_width: number; source_height: number }
    density: { method: string; sigma_cells: number; encoding: string }
    time_limit_seconds: number
    skirmish_rule: string
    objective_rule: string
    team_games_scanned?: number
    inventory_validated?: number
    draft_fallback?: number
    dropped?: number
  }
  teams: Record<string, JunglerHeatmapTeam>
}

export async function decodeHeatmapKde(encoded: string | undefined, width = 56, height = width): Promise<Uint8ClampedArray> {
  const expectedSize = width * height
  const density = new Uint8ClampedArray(expectedSize)
  if (!encoded || width < 1 || height < 1) return density
  try {
    const binary = atob(encoded)
    const compressed = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    const compressedBuffer = new ArrayBuffer(compressed.byteLength)
    new Uint8Array(compressedBuffer).set(compressed)
    const stream = new Blob([compressedBuffer]).stream().pipeThrough(new DecompressionStream('deflate'))
    const decoded = await new Response(stream).arrayBuffer()
    if (decoded.byteLength !== expectedSize) return density
    return new Uint8ClampedArray(decoded)
  } catch {
    return density
  }
}

export function selectHeatmapSideData(
  dataset: JunglerHeatmapDataset | null,
  teamId: string,
  slice: HeatmapSlice,
  side: HeatmapSide,
) {
  const teamData = dataset?.teams[teamId]
  const sideData = teamData?.slices[slice]?.[side]
  if (!sideData || !Number.isFinite(sideData.games_included) || sideData.games_included < 0) return null
  return {
    gamesIncluded: sideData.games_included,
    kdeBase64: sideData.kde_b64,
    zoneShares: sideData.zone_shares,
    objectiveSide: sideData.obj_side,
  }
}