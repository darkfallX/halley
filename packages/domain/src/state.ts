export const RUN_NEXT = {
  REQUESTED: ['VALIDATING'],
  VALIDATING: ['PLANNED', 'BLOCKED', 'FAILED'],
  PLANNED: ['READY', 'BLOCKED'],
  READY: ['RUNNING', 'BLOCKED'],
  RUNNING: ['RECONCILING'],
  RECONCILING: ['COMPLETED', 'PARTIAL', 'BLOCKED', 'FAILED', 'RECOVERY_REQUIRED'],
  COMPLETED: [],
  PARTIAL: [],
  BLOCKED: [],
  FAILED: [],
  RECOVERY_REQUIRED: ['RECONCILING'],
} as const satisfies Record<string, readonly string[]>
export type RunState = keyof typeof RUN_NEXT

export const STEP_NEXT = {
  PENDING: ['OBSERVED', 'REJECTED_PREFLIGHT', 'UNSUPPORTED', 'CANCELLED'],
  // CHECKED is the end for a step that only looks. It sends nothing, so there is nothing to confirm.
  OBSERVED: ['QUOTED', 'CHECKED', 'REJECTED_PREFLIGHT', 'CANCELLED'],
  // It may go back and ask again, for example when a price got too old. Nothing was signed or sent by then.
  QUOTED: ['SIMULATED', 'OBSERVED', 'REJECTED_PREFLIGHT', 'EXPIRED', 'CANCELLED'],
  SIMULATED: ['POLICY_CHECKED', 'REJECTED_PREFLIGHT', 'EXPIRED', 'CANCELLED'],
  POLICY_CHECKED: ['RESERVED', 'REJECTED_ONCHAIN', 'EXPIRED', 'CANCELLED'],
  RESERVED: ['AUTHORIZED', 'EXPIRED', 'CANCELLED'],
  AUTHORIZED: ['SUBMITTED', 'EXPIRED'],
  // EXPIRED needs proof: the network passed the deadline without it. A timeout on our side is not proof.
  SUBMITTED: ['CONFIRMED', 'REJECTED_ONCHAIN', 'EXPIRED', 'UNKNOWN_SUBMISSION'],
  UNKNOWN_SUBMISSION: ['CONFIRMED', 'REJECTED_ONCHAIN', 'EXPIRED'],
  CONFIRMED: ['RECONCILED', 'AWAITING_EXTERNAL', 'RECOVERING'],
  AWAITING_EXTERNAL: ['RECONCILED', 'RECOVERING'],
  RECOVERING: ['RECONCILED'],
  RECONCILED: [],
  CHECKED: [],
  UNSUPPORTED: [],
  REJECTED_PREFLIGHT: [],
  REJECTED_ONCHAIN: [],
  EXPIRED: [],
  CANCELLED: [],
} as const satisfies Record<string, readonly string[]>
export type StepState = keyof typeof STEP_NEXT

const allows = (next: readonly string[], to: string) => next.includes(to)
export const canMoveRun = (from: RunState, to: RunState) => allows(RUN_NEXT[from], to)
export const canMoveStep = (from: StepState, to: StepState) => allows(STEP_NEXT[from], to)
