import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface PlayStatus {
  itemGuid: string;
  ts: number;
  duration: number;
  percentage: number;
}

export interface Subtitle {
  id: string;
  format: string;
  name: string;
}

export interface SavedConfig {
  account?: string;
  domain?: string;
  accessCode?: string;
  useHttps?: boolean;
  history: Array<{
    domain: string;
    account: string;
    accessCode?: string;
    useHttps?: boolean;
  }>;
}

export const api = {
  // 登录与会话
  login: (
    baseUrl: string,
    username: string,
    password: string,
    accessCode = "",
  ) =>
    invoke<Record<string, unknown>>("login", {
      params: { baseUrl, username, password, accessCode },
    }),
  autoLogin: () => invoke<boolean>("auto_login"),
  fnIdLoginUrl: (fnId: string) =>
    invoke<string>("fn_id_login_url", { fnId }),
  fnIdExtractCode: (url: string) =>
    invoke<string | null>("fn_id_extract_code", { url }),
  fnIdExchangeCode: (code: string, baseUrl: string) =>
    invoke<Record<string, unknown>>("fn_id_exchange_code", { code, baseUrl }),
  getSavedConfig: () => invoke<SavedConfig>("get_saved_config"),
  clearHistory: () => invoke<void>("clear_history"),
  addHistoryItem: (domain: string, account: string, accessCode?: string) =>
    invoke<void>("add_history_item", { domain, account, accessCode }),
  openWebUI: () => invoke<void>("open_web_ui"),
  playMovie: (id: string, sourceIndex = 0) =>
    invoke<void>("play_movie", { id, sourceIndex }),
  deleteHistoryItem: (domain: string, account: string) =>
    invoke<void>("delete_history_item", { domain, account }),

  // 媒体库
  getUserInfo: () => invoke<Record<string, unknown>>("get_user_info"),
  listItems: (
    parentGuid = "",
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

  // 播放
  play: (itemGuids: string[], startIndex = 0) =>
    invoke<void>("play", { itemGuids, startIndex }),
  stopPlayback: () => invoke<void>("stop_playback"),
  getPlaybackStatus: () =>
    invoke<{ playing: boolean; status?: PlayStatus }>("get_playback_status"),
  seek: (seconds: number) => invoke<void>("seek", { seconds }),
  reportProgress: (status: PlayStatus) =>
    invoke<void>("report_progress", { status }),

  // 字幕与智能跳过
  listSubtitles: (itemGuid: string) =>
    invoke<Subtitle[]>("list_subtitles", { itemGuid }),
  downloadSubtitles: (subs: Subtitle[]) =>
    invoke<string[]>("download_subtitles", { subs }),
  getSkipInfo: (itemGuid: string) =>
    invoke<[number, number]>("get_skip_info", { itemGuid }),
  setSkipInfo: (parentGuid: string, skipStart: number, skipEnd: number) =>
    invoke<void>("set_skip_info", { parentGuid, skipStart, skipEnd }),

  // 窗口
  minimizeWindow: () => invoke<void>("minimize_window"),
  maximizeWindow: () => invoke<void>("maximize_window"),
  closeWindow: () => invoke<void>("close_window"),
};

export function onProgress(cb: (status: PlayStatus) => void) {
  return listen<PlayStatus>("mpv-progress", (event) => cb(event.payload));
}

export function onMpvExited(cb: (code: number) => void) {
  return listen<number>("mpv-exited", (event) => cb(event.payload));
}
