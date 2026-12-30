/** The Rust engine of the desktop app. Web browsers have none. */
export const ENGINE = import.meta.env.TAURI_ENV_PLATFORM ? 'http://engine.localhost/' : null;
let found: Promise<boolean> | undefined;
export const hasEngine = () =>
  (found ??= ENGINE ? fetch(ENGINE).then((r) => r.ok, () => false) : Promise.resolve(false));
