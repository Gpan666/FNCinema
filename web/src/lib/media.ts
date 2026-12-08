import type { MediaItem } from "./ipc";

export const TYPE_LABEL: Record<string, string> = {
  TV: "剧集",
  Movie: "电影",
  Episode: "剧集",
  Season: "季",
  Video: "视频",
  Person: "影人",
};

const GENRE_CN: Record<number, string> = {
  1: "动作",
  2: "冒险",
  3: "动画",
  4: "喜剧",
  5: "犯罪",
  6: "纪录",
  7: "剧情",
  8: "家庭",
  9: "科幻奇幻",
  10: "历史",
  11: "恐怖",
  12: "音乐",
  13: "悬疑",
  14: "爱情",
  16: "电视电影",
  17: "惊悚",
  18: "战争政治",
  19: "西部",
  30: "动作冒险",
  31: "儿童",
  32: "新闻",
  33: "真人秀",
  35: "肥皂剧",
  36: "脱口秀",
  101: "体育",
  102: "财经",
  103: "教育",
};

const GENRE_EN_CN: Record<string, string> = {
  Action: "动作",
  Adventure: "冒险",
  Animation: "动画",
  Comedy: "喜剧",
  Crime: "犯罪",
  Documentary: "纪录",
  Drama: "剧情",
  Family: "家庭",
  "Sci-Fi & Fantasy": "科幻奇幻",
  History: "历史",
  Horror: "恐怖",
  Music: "音乐",
  Mystery: "悬疑",
  Romance: "爱情",
  "TV Movie": "电视电影",
  Thriller: "惊悚",
  "War & Politics": "战争政治",
  Western: "西部",
  "Action & Adventure": "动作冒险",
  Kids: "儿童",
  News: "新闻",
  Reality: "真人秀",
  Soap: "肥皂剧",
  Talk: "脱口秀",
  Sports: "体育",
  Finance: "财经",
  Education: "教育",
};

export function genreName(id: number, fallback?: string) {
  return GENRE_CN[id] ?? (fallback ? GENRE_EN_CN[fallback] ?? fallback : String(id));
}

export function firstImage(value: unknown): string | undefined {
  if (typeof value === "string") return value || undefined;
  if (Array.isArray(value)) {
    const hit = value.find((entry) => typeof entry === "string" && entry);
    return hit as string | undefined;
  }
  return undefined;
}

export function yearOf(item?: { release_date?: string | null; air_date?: string | null } | null) {
  const value = item?.release_date || item?.air_date || "";
  return value.slice(0, 4);
}

export function ratingOf(value: unknown) {
  const score = Number(value);
  return Number.isFinite(score) && score > 0 ? score : null;
}

export function progressOf(item?: MediaItem | null) {
  if (!item || !item.duration || !item.ts) return 0;
  return Math.max(0, Math.min(100, Math.round((item.ts / item.duration) * 100)));
}

export function metaLine(item?: MediaItem | null) {
  if (!item) return "";
  const parts: string[] = [];
  const year = yearOf(item);
  if (year) parts.push(year);
  if (item.type) parts.push(TYPE_LABEL[item.type] ?? item.type);
  const score = ratingOf(item.vote_average);
  if (score) parts.push(`★ ${score.toFixed(1)}`);
  return parts.join(" · ");
}

export function runtimeText(minutes?: number | null) {
  if (!minutes || minutes <= 0) return "";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h} 小时 ${m} 分钟` : `${m} 分钟`;
}

export function episodeTag(item?: {
  season_number?: number;
  episode_number?: number;
} | null) {
  if (!item) return "";
  const season = item.season_number ?? 0;
  const episode = item.episode_number ?? 0;
  if (!season && !episode) return "";
  return `S${season || 1}E${episode || 1}`;
}
