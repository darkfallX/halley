import { bridge } from './bridge.ts'
import { currency } from './currency.ts'
import type { Journey } from './journey.ts'
import { lending } from './lending.ts'
import { liquidity } from './liquidity.ts'
import { restricted } from './restricted.ts'
import { services } from './services.ts'
import { smart } from './smart.ts'

export { finishCrossings } from './crossing.ts'
export type { Journey, Kit } from './journey.ts'
export { runJourney } from './run.ts'
export { sealJourney, verifyJourney } from './receipt.ts'
export { SOROSWAP, ROUTES } from './liquidity.ts'
export { USDC, XLM } from './money.ts'
export { FACILITATOR, PaidReports, REPORT_PRICE } from './shop.ts'
export { CHANNEL_CODE, LOOK_ONCE, LOOK_ON_TAB, Looks, WAIT } from './tabs.ts'
export const JOURNEYS: Journey[] = [currency, liquidity, lending, bridge, services, smart, restricted]
export const infoOf = ({ run: _, ...info }: Journey) => info
