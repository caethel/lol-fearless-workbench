import verifiedDuosData from '../../../etl/verified_duos.json'
import type { Role } from './sliceData'

export type VerifiedDuo = {
  champs: [string, string]
  roles: [Role, Role]
}

type VerifiedDuosFile = {
  checked_patch: string
  duos: VerifiedDuo[]
}

const verifiedDuos = verifiedDuosData as VerifiedDuosFile

export const verifiedDuoPatch = verifiedDuos.checked_patch
export const verifiedDuoPairs = verifiedDuos.duos