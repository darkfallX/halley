/** Something a real app or network did not do as it should. Anything else that goes wrong is ours. */
export class AppFault extends Error {}

/** A server that breaks may send a whole web page along with its error. Nobody needs to read that. */
export const withoutPage = (said: string) => said.replace(/:?\s*<(!doctype|html)[\s\S]*$/i, '')
