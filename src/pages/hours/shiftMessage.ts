import { buildShiftMessage, displayFirstName } from '../../lib/workforce/pay'
import type { ShiftInput } from '../../lib/workforce/types'

/** Copy the report text for the team WhatsApp group. Start it before any await (iOS Safari). */
export function copyShiftMessage(input: ShiftInput, ownerName: string, allNames: string[]): Promise<void> {
  const text = buildShiftMessage(input, displayFirstName(ownerName, allNames))
  return navigator.clipboard?.writeText(text).catch(() => {}) ?? Promise.resolve()
}
