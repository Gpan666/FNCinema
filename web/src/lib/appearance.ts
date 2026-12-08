import { useEffect, useState, useSyncExternalStore } from "react";

export type ThemeMode = "system" | "light" | "dark";

export interface AppearanceSettings {
  theme: ThemeMode;
  year: boolean;
  type: boolean;
  rating: boolean;
  watched: boolean;
  resolution: boolean;
}

const STORAGE_KEY = "fntv.appearance.v1";

const DEFAULTS: AppearanceSettings = {
  theme: "dark",
  year: true,
  type: true,
  rating: true,
  watched: true,
  resolution: true,
};

function load(): AppearanceSettings {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const value = JSON.parse(raw) as Partial<AppearanceSettings>;
    return {
      theme:
        value.theme === "light" || value.theme === "system" || value.theme === "dark"
          ? value.theme
          : DEFAULTS.theme,
      year: value.year !== false,
      type: value.type !== false,
      rating: value.rating !== false,
      watched: value.watched !== false,
      resolution: value.resolution !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

let state: AppearanceSettings = load();
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

/** 把卡片样式开关同步到 <html> 的 data 属性，由 CSS 控制显示。 */
export function applyAppearance() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.showRating = String(state.rating);
  root.dataset.showWatched = String(state.watched);
  root.dataset.showResolution = String(state.resolution);
}

export function getAppearance() {
  return state;
}

export function setAppearance(patch: Partial<AppearanceSettings>) {
  state = { ...state, ...patch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略存储失败
  }
  applyAppearance();
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 组件内读取外观设置，变更时自动刷新。 */
export function useAppearance() {
  return useSyncExternalStore(subscribe, getAppearance, getAppearance);
}

/** 当前系统是否为深色。 */
export function useSystemDark() {
  const [dark, setDark] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches,
  );

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (event: MediaQueryListEvent) => setDark(event.matches);
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);

  return dark;
}

export function resolveLight(settings: AppearanceSettings, systemDark: boolean) {
  return settings.theme === "light" || (settings.theme === "system" && !systemDark);
}

applyAppearance();
