import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface PlayStatus {
  itemGuid: string;
  ts: number;
  duration: number;
  percentage: number;
}

export const api = {
  login: (baseUrl: string, username: string, password: string) =>
    invoke<Record<string, unknown>>("login", {
      baseUrl,
      username,
      password,
    }),
  getUserInfo: () => invoke<Record<string, unknown>>("get_user_info"),
  listItems: (
    parentGuid: string,
    sortColumn?: string,
    sortType?: string,
  ) =>
    invoke<Record<string, unknown>>("list_items", {
      parentGuid,
      sortColumn,
      sortType,
    }),
  getPlayInfo: (itemGuid: string) =>
    invoke<Record<string, unknown>>("get_play_info", { itemGuid }),
  play: (itemGuids: string[], startIndex: number) =>
    invoke<void>("play", { itemGuids, startIndex }),
  stopPlayback: () => invoke<void>("stop_playback"),
  reportProgress: (status: PlayStatus) =>
    invoke<void>("report_progress", { status }),
  minimizeWindow: () => invoke<void>("minimize_window"),
  maximizeWindow: () => invoke<void>("maximize_window"),
  closeWindow: () => invoke<void>("close_window"),
};

export function onProgress(cb: (status: PlayStatus) => void) {
  return listen<PlayStatus>("mpv-progress", (event) => cb(event.payload));
}
