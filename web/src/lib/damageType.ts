export type DamageType = 'AD' | 'AP' | 'Hybrid' | 'Tank/Utility'

const championGroups: Record<DamageType, string[]> = {
  AD: `aatrox ambessa aphelios ashe camille caitlyn corki darius draven ezreal fiora gangplank garen gnar graves hecarim irelia jarvaniv jayce jhin jinx kalista khazix kindred kled leesin lucian missfortune naafiri nasus nilah nocturne olaf pantheon pyke qiyana quinn reksai renekton riven senna sett sivir smolder talon tristana trundle tryndamere twitch urgot vayne vi viego warwick wukong xayah xinzhao yasuo yone yorick zed zeri zaahen yunara`.split(' '),
  AP: `ahri akali anivia annie aurelionsol aurora azir brand cassiopeia diana ekko elise fiddlesticks gragas gwen hwei karthus kassadin kennen leblanc lillia lissandra locke lux malzahar mel mordekaiser morgana neeko nidalee orianna rumble ryze seraphine shyvana singed swain sylas syndra taliyah twistedfate veigar vex viktor vladimir xerath ziggs zoe zyra`.split(' '),
  Hybrid: `jax kaisa kogmaw varus`.split(' '),
  'Tank/Utility': `alistar amumu bard blitzcrank braum chogath drmundo galio ivern janna karma ksante leona lulu malphite maokai milio nami nautilus ornn poppy rakan rammus rell renataglasc sejuani shen sion skarner sona soraka tahmkench taric thresh udyr volibear yuumi zac zilean`.split(' '),
}

export const damageTypeByChampion: Record<string, DamageType> = Object.fromEntries(
  Object.entries(championGroups).flatMap(([damageType, keys]) =>
    keys.map((key) => [key, damageType as DamageType]),
  ),
)

export function damageTypeForChampion(key: string): DamageType | undefined {
  return damageTypeByChampion[key]
}