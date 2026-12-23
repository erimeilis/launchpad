// Stub native IPC and render translation keys for locale-independent selectors.
export const events = new Map();
export const catalog = { apps: [] };
export async function invoke(command) {
  if (command === "get_installed_apps_fast") return catalog.apps;
  if (command === "get_system_accent_color") return "#007aff";
}
export async function listen(name, fn) {
  if (!events.has(name)) events.set(name, new Set());
  const listeners = events.get(name);
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const currentMonitor = async () => null;
export const getCurrentWindow = () => ({
  show: async () => {},
  minimize: async () => {},
  onFocusChanged: async () => () => {},
});
export const useTranslation = () => ({ t: (key) => key, i18n: { language: "en" } });
export const initReactI18next = { type: "3rdParty", init() {} };
