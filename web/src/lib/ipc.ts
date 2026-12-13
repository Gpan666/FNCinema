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

export interface HomeHero {
  guid: string;
  title: string;
  subtitle: string;
  poster: string | null;
  type: string;
  overview: string | null;
  rating: string | number | null;
  year: string;
  seasonNumber: number;
  episodeNumber: number;
  progress: number;
  detailPath: string;
}

export interface HeroItem {
  guid: string;
  playGuid: string;
  title: string;
  subtitle: string;
  backdrop: string | null;
  /** 服务器提供的全部背景图（用于轮播多图） */
  backdrops?: string[] | null;
  /** 服务器提供的片名 Logo（透明艺术字图片） */
  logo?: string[] | string | null;
  poster: string | null;
  type: string;
  overview: string | null;
  rating: string | number | null;
  year: string;
  originalTitle: string | null;
  imdbId: string | null;
  progress: number;
  seasonNumber: number;
  episodeNumber: number;
}

export interface ContinueItem {
  guid: string;
  title: string;
  subtitle: string;
  poster: string | null;
  type: string;
  seasonNumber: number;
  episodeNumber: number;
  ts: number;
  duration: number;
  progress: number;
  detailPath: string;
}

export interface RecentItem {
  guid: string;
  title: string;
  poster: string | null;
  type: string;
  year: string;
  rating: string | number | null;
  detailPath: string;
}

export interface HomeData {
  hero: HeroItem | null;
  heroes?: HeroItem[];
  continueWatching: ContinueItem[];
  recent: RecentItem[];
}

/** 媒体库分类（/mediadb/list） */
export interface LibraryInfo {
  guid: string;
  title: string;
  category: string;
  poster: string;
  posters: string[] | null;
  count?: number;
}

export interface LibraryListData {
  libraries: LibraryInfo[];
  sum: Record<string, number>;
}

/** 条目（item/list、search/list、favorite/list、season/list、episode/list 共用） */
export interface MediaItem {
  guid: string;
  title: string;
  type: string;
  poster?: string | null;
  overview?: string | null;
  release_date?: string | null;
  air_date?: string | null;
  vote_average?: string | number | null;
  content_rating?: string | null;
  is_favorite?: number | boolean;
  is_watched?: number | boolean;
  watched?: number;
  watched_ts?: number;
  ts?: number;
  duration?: number;
  runtime?: number | null;
  episode_number?: number;
  season_number?: number;
  number_of_seasons?: number;
  number_of_episodes?: number;
  local_number_of_seasons?: number;
  local_number_of_episodes?: number;
  ancestor_guid?: string;
  ancestor_name?: string | null;
  ancestor_category?: string | null;
  parent_guid?: string;
  parent_title?: string | null;
  tv_title?: string | null;
  original_title?: string | null;
  imdb_id?: string | null;
  backdrops?: string | null;
  posters?: string | null;
  logos?: string | null;
  genres?: number[] | null;
  production_countries?: string[] | null;
  can_play?: number;
  play_item_guid?: string;
  status?: string;
  media_stream?: {
    resolutions?: string[] | null;
    color_range_type?: string[] | null;
    audio_type?: string[] | null;
  } | null;
}

export interface ItemListData {
  list: MediaItem[];
  total: number;
}

export interface Genre {
  id: number;
  value: string;
}

/** 媒体库管理条目（/mdb/list） */
export interface MdbLibrary {
  guid: string;
  name: string;
  category: string;
  dir_list: string[];
  lan?: string;
  poster?: string;
  posters?: string[];
  last_update_time?: number;
  refresh_disabled?: boolean;
  prefer_local_nfo?: number;
  skip_filesize?: number;
  auto_scrap_subtitle?: number;
}

export interface IptvCreateInput {
  /** url：链接导入；text：粘贴内容或本地文件内容；local_file：NAS 文件路径 */
  sourceType: "url" | "text" | "local_file";
  sourceUrl?: string;
  content?: string;
  localFilePath?: string;
  refreshInterval?: number;
}

export interface MdbCreateInput {
  name: string;
  category: "Movie" | "TV" | "Mix" | "IPTV" | "Others";
  dirList: string[];
  /** 元数据语言；"any" 表示任意语言 */
  metaLang?: string;
  includeAdult?: boolean;
  preferLocalNfo?: boolean;
  skipFileSizeEnabled?: boolean;
  skipFileSize?: number;
  autoScrapSubtitle?: boolean;
  subtitleLang?: string;
  /** Others 类型：0 = Folder，1 = Flatten */
  viewType?: number;
  iptv?: IptvCreateInput;
}

export interface SysConfig {
  supported_languages?: string[];
  default_language?: string;
  server_name?: string;
  region?: string;
}

export interface ScheduleTask {
  name: string;
  type: string;
  interval: number;
  status: number;
  total_count: number;
  finished_count: number;
  last_run_start_time?: number;
  last_run_end_time?: number;
}

export interface ServerUser {
  guid: string;
  username: string;
  is_admin: number;
  is_banned?: boolean;
  banned_until?: number;
  last_login_time?: number;
  media_permission?: number;
  sources?: Array<{ source: string; source_name: string }>;
  mediadb_list?: Array<{ guid: string; title: string }>;
}

export interface ServerInfo {
  guid: string;
  name: string;
  lan: string;
  file_monitor: number;
  region: string;
  gpu_acc: number;
  gpu_prefer: number;
  cpu_allow_decoding: number;
  meta_dir: string;
  meta_dir_vol_index?: number;
  mediasrv_cache_dir: string;
  mediasrv_cache_vol_index?: number;
  direct_link_enable: number;
  direct_link_allowed_level: number;
  supported_languages: string[];
  default_language: string;
  [key: string]: unknown;
}

export interface GpuInfo {
  sequence: number;
  model: string;
}

export interface StorageVolume {
  index: number;
  size: number;
  used: number;
  state: number;
  sysname?: string;
  uuid?: string;
  voltype?: number;
}

export interface StorageVols {
  vols: StorageVolume[];
  total: number;
  default_vol_index: number;
}

export interface AuthDir {
  path: string;
  storageType?: number;
  uname?: string;
  type?: number;
  [key: string]: unknown;
}

export interface AuthDirList {
  isFnOS: boolean;
  authDirList: AuthDir[];
}

export interface FolderEntry {
  filename: string;
  is_dir: boolean;
  file_size?: number;
  trim_name?: string;
  trim_id?: string;
  [key: string]: unknown;
}

export interface TmdbArtwork {
  backdrop?: string | null;
  poster?: string | null;
  logo?: string | null;
  backdrops?: string[] | null;
  tmdbId?: number | null;
}

export interface MediaFile {
  media_guid: string;
  item_guid?: string;
  filename?: string;
  file_path?: string;
  duration?: number;
  season_number?: number;
  episode_number?: number;
  [key: string]: unknown;
}

export interface TmdbCredits {
  cast: Array<{
    name: string;
    role?: string | null;
    order?: number | null;
    image?: string | null;
  }>;
  crew: Array<{
    name: string;
    job?: string | null;
    image?: string | null;
  }>;
}

export interface TmdbSettings {
  apiKey?: string | null;
  proxy?: string | null;
  hasKey: boolean;
}

export interface DanmakuSettings {
  apiServer?: string | null;
  platform?: string | null;
  fontSize: number;
  opacity: number;
  outline: number;
  shadow: number;
  scrollTime: number;
  displayArea: number;
  bold: boolean;
}

export interface DanmakuSettingsInput {
  apiServer: string;
  platform?: string;
  fontSize: number;
  opacity: number;
  outline: number;
  shadow: number;
  scrollTime: number;
  displayArea: number;
  bold: boolean;
}

export interface TmdbQuery {
  title: string;
  originalTitle?: string;
  year?: string;
  mediaType: "tv" | "movie";
  imdbId?: string;
}

export interface Person {
  guid?: string;
  person_guid?: string;
  name?: string;
  original_name?: string;
  character?: string;
  role?: string;
  job?: string;
  department?: string;
  known_for_department?: string;
  order?: number;
  avatar?: string;
  profile_path?: string;
  [key: string]: unknown;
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
  logout: () => invoke<void>("logout"),
  playMovie: (id: string, sourceIndex = 0) =>
    invoke<void>("play_movie", { id, sourceIndex }),
  deleteHistoryItem: (domain: string, account: string) =>
    invoke<void>("delete_history_item", { domain, account }),

  // 媒体库
  getUserInfo: () => invoke<Record<string, unknown>>("get_user_info"),
  getSysConfig: (baseUrl: string) =>
    invoke<SysConfig>("get_sys_config", { baseUrl }),
  listItems: (parentGuid = "", sortColumn?: string, sortType?: string) =>
    invoke<Record<string, unknown>>("list_items", {
      parentGuid,
      sortColumn,
      sortType,
    }),
  libraryList: () => invoke<LibraryListData>("library_list"),
  libraryItems: (
    ancestorGuid?: string,
    sortColumn?: string,
    sortType?: string,
  ) =>
    invoke<ItemListData>("library_items", {
      ancestorGuid,
      sortColumn,
      sortType,
    }),
  itemDetail: (guid: string) => invoke<MediaItem>("item_detail", { guid }),
  seasonList: (guid: string) => invoke<MediaItem[]>("season_list", { guid }),
  episodeList: (guid: string) => invoke<MediaItem[]>("episode_list", { guid }),
  searchItems: (q: string) => invoke<MediaItem[]>("search_items", { q }),
  favoriteList: () => invoke<MediaItem[]>("favorite_list"),
  favoriteSet: (guid: string, favorite: boolean) =>
    invoke<void>("favorite_set", { guid, favorite }),
  peopleList: (guid: string) => invoke<Person[]>("people_list", { guid }),
  genreList: () => invoke<Genre[]>("genre_list"),
  mdbList: () => invoke<MdbLibrary[]>("mdb_list"),
  mdbCreate: (params: MdbCreateInput) => invoke<unknown>("mdb_create", { params }),
  mdbScan: (guid: string) => invoke<void>("mdb_scan", { guid }),
  mdbScanAll: () => invoke<void>("mdb_scan_all"),
  mdbDelete: (guid: string) => invoke<void>("mdb_delete", { guid }),
  taskScheduleList: () => invoke<ScheduleTask[]>("task_schedule_list"),
  taskRunning: () => invoke<ScheduleTask[]>("task_running"),
  taskScheduleSetting: () => invoke<{ task_switch?: string }>("task_schedule_setting"),
  taskScheduleSet: (taskSwitch: string) =>
    invoke<unknown>("task_schedule_set", { taskSwitch }),
  userList: () => invoke<ServerUser[]>("user_list"),
  userCreate: (payload: Record<string, unknown>) =>
    invoke<unknown>("user_create", { payload }),
  userUpdate: (guid: string, payload: Record<string, unknown>) =>
    invoke<unknown>("user_update", { guid, payload }),
  userDelete: (guid: string) => invoke<void>("user_delete", { guid }),
  userDefaultPermission: () =>
    invoke<{ media_permission: number; mediadb_list: Array<{ guid: string; title: string }> }>(
      "user_default_permission",
    ),
  userUpdateDefaultPermission: (payload: Record<string, unknown>) =>
    invoke<unknown>("user_update_default_permission", { payload }),
  serverInfo: () => invoke<ServerInfo>("server_info"),
  serverUpdate: (payload: Record<string, unknown>) =>
    invoke<unknown>("server_update", { payload }),
  serverGpuList: () => invoke<GpuInfo[]>("server_gpu_list"),
  serverAllVols: () => invoke<StorageVols>("server_all_vols"),
  serverAuthorizedDirs: () => invoke<AuthDirList>("server_authorized_dirs"),
  serverPath: (path: string) => invoke<FolderEntry[]>("server_path", { path }),
  searchRebuild: () => invoke<void>("search_rebuild"),
  changePassword: (password: string) =>
    invoke<unknown>("change_password", { password }),
  getTmdbSettings: () => invoke<TmdbSettings>("get_tmdb_settings"),
  getDanmakuSettings: () => invoke<DanmakuSettings>("get_danmaku_settings"),
  saveDanmakuSettings: (input: DanmakuSettingsInput) =>
    invoke<void>("save_danmaku_settings", { ...input }),
  saveTmdbSettings: (apiKey: string, proxy?: string) =>
    invoke<void>("save_tmdb_settings", { apiKey, proxy }),
  clearTmdbSettings: () => invoke<void>("clear_tmdb_settings"),
  testTmdb: () => invoke<void>("test_tmdb"),
  tmdbArtwork: (query: TmdbQuery) =>
    invoke<TmdbArtwork>("tmdb_artwork", { query }),
  tmdbCredits: (query: TmdbQuery) =>
    invoke<TmdbCredits>("tmdb_credits", { query }),
  itemEditDetail: (itemGuid: string) =>
    invoke<Record<string, unknown>>("item_edit_detail", { itemGuid }),
  itemSaveEdit: (payload: Record<string, unknown>) =>
    invoke<void>("item_save_edit", { payload }),
  itemRefresh: (itemGuid: string) =>
    invoke<void>("item_refresh", { itemGuid }),
  itemWatched: (guid: string, watched: boolean) =>
    invoke<void>("item_watched", { guid, watched }),
  itemDelete: (guid: string, deleteFile = false) =>
    invoke<void>("item_delete", { guid, deleteFile }),
  scrapUnscrap: (guid: string) =>
    invoke<void>("scrap_unscrap", { guid }),
  scrapSearch: (payload: Record<string, unknown>) =>
    invoke<unknown>("scrap_search", { payload }),
  scrapRescrap: (payload: Record<string, unknown>) =>
    invoke<void>("scrap_rescrap", { payload }),
  scrapBatchRescrap: (payload: Record<string, unknown>) =>
    invoke<void>("scrap_batch_rescrap", { payload }),
  mediaFiles: (guid: string) =>
    invoke<MediaFile[]>("media_files", { guid }),
  mediaBatchDelete: (mediaGuids: string[], deleteFile = false) =>
    invoke<void>("media_batch_delete", { mediaGuids, deleteFile }),
  getPlayInfo: (itemGuid: string) =>
    invoke<Record<string, unknown>>("get_play_info", { itemGuid }),
  /** 服务端播放记录（play/list 台账）：决定「继续播放 / 播放」 */
  playProgress: (guid: string) =>
    invoke<{
      hasProgress: boolean;
      guid: string;
      ts: number;
      duration: number;
      title: string;
      tvTitle: string;
      seasonNumber: number;
      episodeNumber: number;
    }>("play_progress", { guid }),

  // 首页
  homeData: () => invoke<HomeData>("home_data"),
  fetchImage: (path: string, width?: number) =>
    invoke<string>("fetch_image", { path, width }),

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
  getExitMode: () => invoke<string>("get_exit_mode"),
  setExitMode: (mode: string) => invoke<void>("set_exit_mode", { mode }),
};

export function onProgress(cb: (status: PlayStatus) => void) {
  return listen<PlayStatus>("mpv-progress", (event) => cb(event.payload));
}

export function onMpvExited(cb: (code: number) => void) {
  return listen<number>("mpv-exited", (event) => cb(event.payload));
}
