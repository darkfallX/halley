import { bridge } from './bridge.ts'
import { currency } from './currency.ts'
import type { Journey } from './journey.ts'
import { lending } from './lending.ts'
import { liquidity } from './liquidity.ts'
import { privacy, privateLibrary } from './privacy.ts'
import { restricted } from './restricted.ts'
import { services } from './services.ts'
import { smart } from './smart.ts'
import { paymentLibrary } from './tabs.ts'

export { finishCrossings } from './crossing.ts'
export { type Journey, type Kit, stepsOf } from './journey.ts'
export type { Dollar } from './trip.ts'
export { runJourney } from './run.ts'
export { sealJourney, verifyJourney } from './receipt.ts'
export { AQUARIUS, AQUARIUS_ROUTER, findAquarius } from './aquarius.ts'
export { SOROSWAP, ROUTES, orderFor, realPrices } from './liquidity.ts'
export { USDC, XLM, newAccount } from './money.ts'
export { FACILITATOR, PaidReports, REPORT_PRICE } from './shop.ts'
export { CHANNEL_CODE, LOOK_ONCE, LOOK_ON_TAB, Looks, WAIT } from './tabs.ts'
/**
 * Two trips bring libraries that take seconds to load, and nothing else in a program runs meanwhile. A server loads them
 * before anyone is there, so that it never stands still in the middle of somebody's trip.
 */
export const loadLibraries = async () => void (await Promise.all([privateLibrary(), paymentLibrary()]))
export const JOURNEYS: Journey[] = [currency, liquidity, lending, bridge, services, privacy, smart, restricted]
export const infoOf = ({ run: _, giveBack: __, ...info }: Journey) => info
