type DataDragonChampion = {
  id?: string
  name?: string
  image?: { full?: string }
}

type DataDragonChampionResponse = {
  data?: Record<string, DataDragonChampion>
}

let portraitLookupPromise: Promise<Map<string, string>> | undefined

export function normalizeChampionLookup(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

async function loadPortraitLookup() {
  try {
    const versionsResponse = await fetch('https://ddragon.leagueoflegends.com/api/versions.json')
    if (!versionsResponse.ok) return new Map<string, string>()
    const versions = await versionsResponse.json() as string[]
    const version = versions[0]
    if (!version) return new Map<string, string>()

    const cacheKey = `fearless-ddragon-portraits-${version}`
    try {
      const cached = sessionStorage.getItem(cacheKey)
      if (cached) {
        const entries = JSON.parse(cached) as [string, string][]
        if (Array.isArray(entries)) return new Map(entries)
      }
    } catch {
      // Storage can be unavailable in private or restricted browser contexts.
    }

    const championResponse = await fetch(
      `https://ddragon.leagueoflegends.com/cdn/${version}/data/en_US/champion.json`,
    )
    if (!championResponse.ok) return new Map<string, string>()
    const payload = await championResponse.json() as DataDragonChampionResponse
    const portraits = new Map<string, string>()
    Object.values(payload.data ?? {}).forEach((champion) => {
      const filename = champion.image?.full
      if (!filename) return
      const imageUrl = `https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${filename}`
      const championNames = [champion.id, champion.name]
      championNames.forEach((name) => {
        if (name) portraits.set(normalizeChampionLookup(name), imageUrl)
      })
    })

    try {
      sessionStorage.setItem(cacheKey, JSON.stringify(Array.from(portraits.entries())))
    } catch {
      // The in-memory map remains usable when session storage is unavailable.
    }
    return portraits
  } catch {
    return new Map<string, string>()
  }
}

export function getChampionPortraitUrl(name: string, key: string) {
  portraitLookupPromise ??= loadPortraitLookup()
  return portraitLookupPromise.then((portraits) => (
    portraits.get(normalizeChampionLookup(name))
    ?? portraits.get(normalizeChampionLookup(key))
  ))
}