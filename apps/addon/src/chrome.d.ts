/** The few parts of the browser's own interface for add-ons that we use. */
declare const chrome: {
  runtime: {
    /** Gone once the add-on was updated or removed while the page stayed open. */
    id?: string
    sendMessage: (message: string) => Promise<any>
    onMessage: { addListener: (hear: (message: string, from: unknown, answer: (value: unknown) => void) => boolean) => void }
  }
  storage: {
    local: { get: (names: string[]) => Promise<any>; set: (values: object) => Promise<void> }
    onChanged: { addListener: (hear: () => void) => void }
  }
}
/** Where Halley is. The build writes it in. */
declare const SERVER: string
