import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  api,
  type Genre,
  type MediaFile,
  type MediaItem,
  type Person,
  type TmdbArtwork,
  type TmdbCredits,
} from "../lib/ipc";
import type { Route } from "../lib/routes";
import {
  firstImage,
  genreName,
  progressOf,
  ratingOf,
  runtimeText,
  yearOf,
} from "../lib/media";
import { useImage } from "../lib/useImage";
import { useAppearance } from "../lib/appearance";
import { EmptyState, EpisodeCard, GridSkeleton } from "./cards";
import { EyeIcon, HeartIcon, MoreIcon, PlayIcon } from "./icons";

interface Props {
  guid: string;
  onNavigate: (route: Route) => void;
  initialDialog?: DialogKind;
}

type DialogKind = "manage" | "match" | "edit" | "delete" | "unscrap" | null;

let genreCache: Genre[] | null = null;
async function loadGenres() {
  if (!genreCache) genreCache = await api.genreList();
  return genreCache;
}

/** 已加载过的演职人员缓存，避免每次进入详情页都重新请求 TMDB。 */
const creditsCache = new Map<string, TmdbCredits>();
/** 服务器自带的演职人员缓存（未配置 TMDB 或 TMDB 无数据时使用） */
const peopleCache = new Map<string, Person[]>();

function isFavorite(item?: MediaItem | null) {
  const value = item?.is_favorite;
  return value === true || value === 1;
}

async function resolveRoot(start: string) {
  let item = await api.itemDetail(start);
  let guard = 0;
  while (
    item &&
    !["TV", "Movie"].includes(item.type) &&
    item.parent_guid &&
    guard < 3
  ) {
    item = await api.itemDetail(item.parent_guid);
    guard += 1;
  }
  return item;
}

/** 季卡片：对齐官方 Web 详情页的多季展示（海报 + 季名 + 集数/年份），
 *  悬停提供播放 / 观看标记 / 三点菜单，与其他竖屏海报保持一致。 */
function SeasonCard({
  season,
  active,
  onClick,
  onAction,
}: {
  season: MediaItem;
  active: boolean;
  onClick: () => void;
  onAction: (kind: "match" | "edit" | "delete" | "unscrap") => void;
}) {
  const poster = useImage(firstImage(season.poster) || firstImage(season.posters), 420);
  const count = season.local_number_of_episodes ?? season.number_of_episodes ?? 0;
  const year = yearOf(season);
  const appearance = useAppearance();
  const [watched, setWatched] = useState(Boolean(season.watched ?? season.is_watched));
  const [busy, setBusy] = useState<"play" | "watched" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [note, setNote] = useState("");
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setWatched(Boolean(season.watched ?? season.is_watched));
  }, [season.guid, season.watched, season.is_watched]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [menuOpen]);

  function notify(text: string) {
    setNote(text);
    window.setTimeout(() => setNote(""), 2200);
  }

  async function play() {
    if (busy) return;
    setBusy("play");
    try {
      await api.playMovie(season.guid);
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(null);
    }
  }

  async function toggleWatched() {
    if (busy) return;
    const next = !watched;
    setWatched(next);
    setBusy("watched");
    try {
      await api.itemWatched(season.guid, next);
    } catch (e) {
      setWatched(!next);
      notify(String(e));
    } finally {
      setBusy(null);
    }
  }

  async function refreshMeta() {
    setMenuOpen(false);
    try {
      await api.itemRefresh(season.guid);
      notify("已提交元数据刷新");
    } catch (e) {
      notify(String(e));
    }
  }

  return (
    <div
      ref={cardRef}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter") onClick();
      }}
      className="group relative block min-w-0 cursor-pointer text-left outline-none"
    >
      <div
        className={`relative aspect-[2/3] rounded-xl bg-white/[0.04] ring-1 transition ${
          active
            ? "ring-2 ring-sky-400"
            : "ring-white/[0.06] group-hover:ring-white/25"
        }`}
      >
        <div className="absolute inset-0 overflow-hidden rounded-xl">
          {poster ? (
            <img
              src={poster}
              alt={season.title}
              draggable={false}
              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[12px] text-white/25">
              暂无封面
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent opacity-0 transition group-hover:opacity-100" />
        </div>

        {active && (
          <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-sky-500 text-white shadow">
            <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3.2">
              <path d="M5 12.5l4.5 4.5L19 7" />
            </svg>
          </span>
        )}

        {/* 悬停操作：播放 / 观看标记 / 三点菜单 */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:pointer-events-auto group-hover:opacity-100">
          <button
            type="button"
            aria-label="播放本季"
            title="播放本季"
            onClick={(e) => {
              e.stopPropagation();
              play();
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/25 backdrop-blur transition hover:bg-black/70"
          >
            {busy === "play" ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            ) : (
              <PlayIcon className="ml-0.5 h-4 w-4" />
            )}
          </button>
        </div>

        <div
          className={`absolute inset-x-2 bottom-2 flex items-center ${
            appearance.watched ? "justify-between" : "justify-end"
          } opacity-0 transition group-hover:opacity-100`}
        >
          {appearance.watched && (
            <button
              type="button"
              aria-label={watched ? "标记本季为未看" : "标记本季为已看"}
              title={watched ? "标记本季为未看" : "标记本季为已看"}
              onClick={(e) => {
                e.stopPropagation();
                toggleWatched();
              }}
              className={`flex h-7 w-7 items-center justify-center rounded-full ring-1 backdrop-blur transition ${
                watched
                  ? "bg-sky-500/85 text-white ring-sky-300/40 hover:bg-sky-500"
                  : "bg-black/55 text-white/85 ring-white/20 hover:bg-black/75 hover:text-white"
              }`}
            >
              {busy === "watched" ? (
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              ) : (
                <EyeIcon className="h-3.5 w-3.5" />
              )}
            </button>
          )}
          <button
            type="button"
            aria-label="更多操作"
            title="更多操作"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((open) => !open);
            }}
            className={`flex h-7 w-7 items-center justify-center rounded-full ring-1 backdrop-blur transition ${
              menuOpen
                ? "bg-white/90 text-black ring-white/50"
                : "bg-black/55 text-white/85 ring-white/20 hover:bg-black/75 hover:text-white"
            }`}
          >
            <MoreIcon className="h-4 w-4" />
          </button>
        </div>

        {menuOpen && (
          <div
            className="absolute bottom-10 right-1 z-30 w-[168px] rounded-xl border border-white/10 bg-[#202229]/95 p-1.5 shadow-2xl backdrop-blur"
            onClick={(e) => e.stopPropagation()}
          >
            <PosterMenuItem
              label="手动匹配影片"
              onClick={() => {
                setMenuOpen(false);
                onAction("match");
              }}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="m4 20 4.5-1 9.8-9.8a2 2 0 0 0-2.8-2.8L5.7 16.2 4 20z" />
                  <path d="M14 7.5l2.5 2.5" />
                </svg>
              }
            />
            <PosterMenuItem
              label="解除匹配影片"
              onClick={() => {
                setMenuOpen(false);
                onAction("unscrap");
              }}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M4 4l16 16" />
                  <path d="M9.5 5.5A6.5 6.5 0 0 1 20 12c-.4.9-1.2 1.9-2.2 2.8" />
                  <path d="M6.1 7.6C4.6 8.9 3.5 10.5 3 12a6.5 6.5 0 0 0 10.9 3.1" />
                </svg>
              }
            />
            <div className="my-1 h-px bg-white/10" />
            <PosterMenuItem
              label="刷新元数据"
              onClick={refreshMeta}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M20 11a8 8 0 1 0-2.3 6.3" />
                  <path d="M20 4v6h-6" />
                </svg>
              }
            />
            <PosterMenuItem
              label="编辑元数据"
              onClick={() => {
                setMenuOpen(false);
                onAction("edit");
              }}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
                  <path d="M8 8.5h8M8 12h8M8 15.5h5" />
                </svg>
              }
            />
            <div className="my-1 h-px bg-white/10" />
            <PosterMenuItem
              danger
              label="删除"
              onClick={() => {
                setMenuOpen(false);
                onAction("delete");
              }}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M4 7h16" />
                  <path d="M9 7V4.5h6V7" />
                  <path d="M6.5 7l.8 12.5a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7" />
                  <path d="M10 11v6M14 11v6" />
                </svg>
              }
            />
          </div>
        )}

        {note && (
          <div className="absolute inset-x-2 top-2 z-40 rounded-lg bg-black/75 px-2 py-1.5 text-center text-[11px] leading-4 text-white/90 backdrop-blur">
            {note}
          </div>
        )}
      </div>
      <div
        className={`mt-2 truncate text-[13px] font-medium ${
          active ? "text-sky-300" : "text-white/85"
        }`}
      >
        {season.title || `第 ${season.season_number} 季`}
      </div>
      <div className="mt-0.5 text-[11.5px] text-white/40">
        {count ? `共 ${count} 集` : "暂无剧集"}
        {appearance.year && year ? ` · ${year}` : ""}
      </div>
    </div>
  );
}

/** 季卡片菜单项（与海报卡片视觉一致） */
function PosterMenuItem({
  icon,
  label,
  danger,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition hover:bg-white/10 ${
        danger ? "text-red-300 hover:bg-red-500/15" : "text-white/80 hover:text-white"
      }`}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-white/55">
        {icon}
      </span>
      {label}
    </button>
  );
}

/* ---------- 规格标签 ---------- */

const RESOLUTION_LABEL: Record<string, string> = {
  "4k": "4K UHD",
  "2160p": "4K UHD",
  "1080p": "1080P",
  "720p": "720P",
  "480p": "480P",
};

function resolutionLabel(value: string) {
  return RESOLUTION_LABEL[value.toLowerCase()] ?? value.toUpperCase();
}

const HDR_META: Record<string, { label: string; className: string }> = {
  DolbyVision: {
    label: "杜比视界",
    className: "bg-fuchsia-500/15 text-fuchsia-200 ring-fuchsia-400/30",
  },
  HDR10: {
    label: "HDR10",
    className: "bg-sky-500/15 text-sky-200 ring-sky-400/30",
  },
  HLG: {
    label: "HLG",
    className: "bg-cyan-500/15 text-cyan-200 ring-cyan-400/30",
  },
  SDR: {
    label: "SDR",
    className: "bg-white/[0.06] text-white/55 ring-white/10",
  },
  dolby: {
    label: "杜比视界",
    className: "bg-fuchsia-500/15 text-fuchsia-200 ring-fuchsia-400/30",
  },
};

const AUDIO_LABEL: Record<string, string> = {
  DolbyAtmos: "杜比全景声",
  DTS: "DTS",
  DolbySurround: "杜比环绕",
  Stereo: "立体声",
  Others: "其他音频",
};

function hdrMeta(value: string) {
  return (
    HDR_META[value] ?? {
      label: value,
      className: "bg-white/[0.06] text-white/55 ring-white/10",
    }
  );
}

export default function DetailPage({ guid, onNavigate, initialDialog }: Props) {
  const [detail, setDetail] = useState<MediaItem | null>(null);
  const [initial, setInitial] = useState<MediaItem | null>(null);
  const [seasons, setSeasons] = useState<MediaItem[]>([]);
  const [seasonGuid, setSeasonGuid] = useState("");
  const [episodes, setEpisodes] = useState<MediaItem[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [favBusy, setFavBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogKind>(initialDialog ?? null);
  /** 季卡片三点菜单的操作目标（为空时弹窗操作剧集本身） */
  const [menuTarget, setMenuTarget] = useState<MediaItem | null>(null);
  const [notice, setNotice] = useState("");
  const [tmdbOn, setTmdbOn] = useState(false);
  const [tmdbArt, setTmdbArt] = useState<TmdbArtwork | null>(null);
  const [tmdbCredits, setTmdbCredits] = useState<TmdbCredits | null>(null);
  const [castExpanded, setCastExpanded] = useState(false);
  const [playBusy, setPlayBusy] = useState(false);
  /** 服务端播放记录（play/list 台账）：决定「继续播放 / 播放」与续播起点 */
  const [progress, setProgress] = useState<Awaited<ReturnType<typeof api.playProgress>> | null>(null);

  useEffect(() => {
    api
      .getTmdbSettings()
      .then((value) => setTmdbOn(Boolean(value.hasKey)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setDetail(null);
    setInitial(null);
    setSeasons([]);
    setSeasonGuid("");
    setEpisodes([]);
    setPeople([]);
    setCastExpanded(false);

    (async () => {
      try {
        const first = await api.itemDetail(guid);
        const root = await resolveRoot(guid);
        if (cancelled) return;
        setInitial(first);
        setDetail(root);
        // 播放记录以服务端 play/list 台账为准（唯一真源）。
        // 拿到后：按钮显示「继续播放」并从记录里的那一集续播。
        setProgress(null);
        api.playProgress(root.guid)
          .then((value) => { if (!cancelled) setProgress(value); })
          .catch(() => { if (!cancelled) setProgress(null); });
        // 演职人员缓存随详情一起就位，避免每次进入先闪一下"暂无演职人员"
        setTmdbCredits(creditsCache.get(root.guid) ?? null);
        setPeople(peopleCache.get(root.guid) ?? []);
        setLoading(false);

        if (root.type === "TV") {
          const list = await api.seasonList(root.guid);
          if (cancelled) return;
          setSeasons(list ?? []);
          const preferred =
            (list ?? []).find(
              (s) => s.season_number === first.season_number && s.guid !== root.guid,
            ) ?? (list ?? [])[0];
          if (preferred) setSeasonGuid(preferred.guid);
        }

        loadGenres()
          .then((value) => {
            if (!cancelled) setGenres(value);
          })
          .catch(() => {});
        // 演职人员：命中缓存直接使用，避免每次进入都重新请求/重新闪一下
        const cachedPeople = peopleCache.get(root.guid);
        if (cachedPeople) {
          if (!cancelled) setPeople(cachedPeople);
        } else {
          api
            .peopleList(root.guid)
            .then((value) => {
              const list = value ?? [];
              peopleCache.set(root.guid, list);
              if (!cancelled) setPeople(list);
            })
            .catch(() => {});
        }
      } catch (e) {
        if (!cancelled) {
          setError(String(e));
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [guid]);

  useEffect(() => {
    if (!seasonGuid) {
      setEpisodes([]);
      setEpisodesLoading(false);
      return;
    }
    let cancelled = false;
    setEpisodesLoading(true);
    api
      .episodeList(seasonGuid)
      .then((list) => {
        if (cancelled) return;
        setEpisodes(list ?? []);
        setEpisodesLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String(e));
        setEpisodesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [seasonGuid]);

  // 配置了 TMDB 时优先用高清背景图与海报，未配置则使用服务器图片
  useEffect(() => {
    if (!tmdbOn || !detail) {
      setTmdbArt(null);
      return;
    }
    let cancelled = false;
    setTmdbArt(null);
    api
      .tmdbArtwork({
        title: detail.original_title || detail.title,
        originalTitle: detail.original_title || undefined,
        year: yearOf(detail) || undefined,
        mediaType: detail.type === "TV" ? "tv" : "movie",
        imdbId: detail.imdb_id || undefined,
      })
      .then((value) => {
        if (!cancelled) setTmdbArt(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [detail?.guid, detail?.type, tmdbOn]);

  const nasBackdrop = useImage(
    firstImage(detail?.backdrops) ||
      firstImage(detail?.poster) ||
      firstImage(initial?.poster),
    2560,
  );
  const nasPoster = useImage(
    firstImage(detail?.poster) || firstImage(detail?.posters),
    600,
  );
  const nasLogo = useImage(firstImage(detail?.logos), 800);
  const backdrop = tmdbArt?.backdrop || nasBackdrop;
  const poster = tmdbArt?.poster || nasPoster;
  const logo = nasLogo || tmdbArt?.logo;
  // 演职人员统一从 TMDB 获取，失败时回退服务器自带数据
  useEffect(() => {
    if (!tmdbOn || !detail) {
      setTmdbCredits(null);
      return;
    }
    const cached = creditsCache.get(detail.guid);
    if (cached) {
      setTmdbCredits(cached);
      return;
    }
    let cancelled = false;
    setTmdbCredits(null);
    api
      .tmdbCredits({
        title: detail.original_title || detail.title,
        originalTitle: detail.original_title || undefined,
        year: yearOf(detail) || undefined,
        mediaType: detail.type === "TV" ? "tv" : "movie",
        imdbId: detail.imdb_id || undefined,
      })
      .then((value) => {
        creditsCache.set(detail.guid, value);
        if (!cancelled) setTmdbCredits(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [detail?.guid, detail?.type, tmdbOn]);

  const effectivePeople = useMemo<Person[]>(() => {
    // 缓存优先：即使状态还没同步，也能直接渲染已缓存的演职人员
    const credits =
      tmdbCredits ?? (detail ? creditsCache.get(detail.guid) ?? null : null);
    if (credits && (credits.cast.length > 0 || credits.crew.length > 0)) {
      const crew: Person[] = credits.crew.map((person) => ({
        name: person.name,
        job: person.job || "",
        avatar: person.image || undefined,
      }));
      const cast: Person[] = credits.cast.map((person) => ({
        name: person.name,
        job: "Actor",
        role: person.role || "",
        order: person.order ?? 999,
        avatar: person.image || undefined,
      }));
      return [...crew, ...cast];
    }
    if (people.length > 0) return people;
    return detail ? peopleCache.get(detail.guid) ?? [] : [];
  }, [tmdbCredits, people, detail]);

  const genreNames = useMemo(() => {
    const ids = detail?.genres ?? [];
    if (!ids.length) return [];
    const map = new Map(genres.map((g) => [g.id, g.value]));
    return ids.map((id) => genreName(id, map.get(id)));
  }, [detail, genres]);

  const specs = useMemo(() => {
    const stream = detail?.media_stream;
    const resolutions = (stream?.resolutions ?? []).filter(Boolean);
    const hdr = (stream?.color_range_type ?? []).filter(Boolean);
    const audio = (stream?.audio_type ?? []).filter(Boolean);
    return { resolutions, hdr, audio };
  }, [detail]);

  const cast = useMemo(() => {
    const castMap = new Map<string, Person>();
    for (const person of effectivePeople) {
      if (person.job !== "Actor" && !person.role) continue;
      const key = person.person_guid || person.name || person.original_name || "";
      if (key && !castMap.has(key)) castMap.set(key, person);
    }
    return Array.from(castMap.values()).sort(
      (a, b) => (a.order ?? 999) - (b.order ?? 999),
    );
  }, [effectivePeople]);

  // 默认只展示主要演员，可展开查看全部
  const visibleCast = castExpanded ? cast : cast.slice(0, 12);
  const canExpandCast = cast.length > 12;

  function runPlay(itemGuid: string) {
    if (playBusy) return;
    setError("");
    setPlayBusy(true);
    api
      .playMovie(itemGuid)
      .catch((e) => setError(String(e)))
      .finally(() => setPlayBusy(false));
  }

  function showNotice(text: string) {
    setNotice(text);
    window.setTimeout(() => setNotice(""), 2600);
  }

  async function refreshMetadata() {
    if (!detail) return;
    setMenuOpen(false);
    try {
      await api.itemRefresh(detail.guid);
      showNotice("已提交元数据刷新");
    } catch (e) {
      setError(String(e));
    }
  }

  function playMain() {
    if (!detail) return;
    // 有续播记录 → 直接播台账里"上次看的那一集"（后端会从该集的进度继续）；
    // 没有 → 播当前条目本身。
    const target = progress?.hasProgress && progress.guid ? progress.guid : detail.guid;
    runPlay(target);
  }

  async function toggleFavorite() {
    if (!detail || favBusy) return;
    const next = !isFavorite(detail);
    setFavBusy(true);
    setDetail({ ...detail, is_favorite: next ? 1 : 0 });
    try {
      await api.favoriteSet(detail.guid, next);
    } catch (e) {
      setDetail({ ...detail, is_favorite: next ? 0 : 1 });
      setError(String(e));
    } finally {
      setFavBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="px-10 pb-16 pt-[72px]">
        <div className="h-[46vh] w-full animate-pulse rounded-2xl bg-white/[0.04]" />
        <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-video animate-pulse rounded-lg bg-white/[0.04]" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !detail) {
    return (
      <div className="px-10 pt-[72px]">
        <EmptyState
          title="加载失败"
          hint={error}
          action={
            <button
              onClick={() => onNavigate({ name: "home" })}
              className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-black"
            >
              返回首页
            </button>
          }
        />
      </div>
    );
  }

  if (!detail) return null;

  /** 弹窗操作对象：季卡片菜单传入季条目，否则为当前剧集/电影 */
  const dialogItem = menuTarget ?? detail;
  const closeDialog = () => {
    setDialog(null);
    setMenuTarget(null);
  };

  const fav = isFavorite(detail);
  const score = ratingOf(detail.vote_average);
  const year = yearOf(detail);
  const mainProgress = initial ? progressOf(initial) : 0;
  // 服务端台账有记录且未看完 → 显示「继续播放」；否则「播放」。
  // 台账未加载完时先按本地数据兜底，避免按钮文案闪一下。
  const canContinue = progress
    ? progress.hasProgress
    : detail.type === "TV"
      ? mainProgress > 0 || episodes.some((ep) => progressOf(ep) > 0)
      : mainProgress > 0;
  const hasSpecs =
    specs.resolutions.length + specs.hdr.length + specs.audio.length > 0;

  return (
    <div className="relative pb-20">
      {/* 页面背景：横图从首屏自然渐隐到页面底色，底部与内容区完全同色，无分界线 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[100vh] w-full overflow-hidden">
        {backdrop ? (
          <img
            src={backdrop}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#1d2130] via-[#121419] to-[#0b0b0d]" />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(to bottom, rgba(11,11,13,0) 36%, rgba(11,11,13,.18) 52%, rgba(11,11,13,.5) 68%, rgba(11,11,13,.86) 84%, #0b0b0d 96%, #0b0b0d 100%)",
          }}
        />
      </div>

      {/* 头图信息层 */}
      <div className="relative z-10 h-[100vh] w-full">
        <div className="absolute inset-x-0 bottom-0 px-10 pb-4 [text-shadow:0_1px_10px_rgba(0,0,0,.55)]">
          <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
            <div className="min-w-0 flex-1">
              {logo ? (
                <img
                  src={logo}
                  alt={detail.title}
                  draggable={false}
                  className="theme-logo w-auto max-w-[min(520px,68vw)] object-contain object-left drop-shadow-[0_6px_28px_rgba(0,0,0,.65)]"
                  style={{ maxHeight: "clamp(70px, 12vh, 108px)" }}
                />
              ) : (
                <h1 className="text-[42px] font-black leading-[1.08] tracking-tight drop-shadow-[0_4px_24px_rgba(0,0,0,.55)]">
                  {detail.title}
                </h1>
              )}
              {detail.original_title && detail.original_title !== detail.title && (
                <div className="mt-1.5 text-[12.5px] text-white/40">{detail.original_title}</div>
              )}

              <div className="mt-5 flex items-center gap-3">
                <button
                  onClick={playMain}
                  disabled={playBusy}
                  className="flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-[13px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-wait disabled:opacity-70"
                >
                  {playBusy ? (
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/25 border-t-black/80" />
                  ) : (
                    <PlayIcon className="h-4 w-4" />
                  )}
                  {playBusy ? "正在启动播放器…" : canContinue ? "继续播放" : "播放"}
                </button>
                <button
                  onClick={toggleFavorite}
                  disabled={favBusy}
                  className={`flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-medium backdrop-blur transition disabled:opacity-50 ${
                    fav
                      ? "bg-rose-500/20 text-rose-200 ring-1 ring-inset ring-rose-400/30 hover:bg-rose-500/30"
                      : "border border-white/20 bg-white/[0.08] text-white/85 hover:bg-white/[0.16]"
                  }`}
                >
                  <HeartIcon filled={fav} className="h-4 w-4" />
                  {fav ? "已收藏" : "收藏"}
                </button>
                <div className="relative">
                  <button
                    onClick={() => setMenuOpen((value) => !value)}
                    aria-label="更多操作"
                    className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/[0.08] text-white/85 backdrop-blur transition hover:bg-white/[0.16]"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
                      <circle cx="5" cy="12" r="1.6" />
                      <circle cx="12" cy="12" r="1.6" />
                      <circle cx="19" cy="12" r="1.6" />
                    </svg>
                  </button>
                  {menuOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                      <div className="absolute bottom-12 left-0 z-50 w-48 overflow-hidden rounded-xl border border-white/10 bg-[#1b1c21]/95 p-1.5 shadow-2xl shadow-black/60 backdrop-blur">
                        {detail.type === "TV" && (
                          <MenuItem
                            icon="episodes"
                            label="管理剧集"
                            onClick={() => {
                              setMenuOpen(false);
                              setMenuTarget(null);
                              setDialog("manage");
                            }}
                          />
                        )}
                        <MenuItem
                          icon="match"
                          label="手动匹配影片"
                          onClick={() => {
                            setMenuOpen(false);
                            setMenuTarget(null);
                            setDialog("match");
                          }}
                        />
                        <MenuItem
                          icon="unmatch"
                          label="解除匹配影片"
                          onClick={() => {
                            setMenuOpen(false);
                            setMenuTarget(null);
                            setDialog("unscrap");
                          }}
                        />
                        <MenuItem icon="refresh" label="刷新元数据" onClick={refreshMetadata} />
                        <MenuItem
                          icon="edit"
                          label="编辑元数据"
                          onClick={() => {
                            setMenuOpen(false);
                            setMenuTarget(null);
                            setDialog("edit");
                          }}
                        />
                        <div className="my-1 h-px bg-white/[0.07]" />
                        <MenuItem
                          icon="delete"
                          label="删除"
                          danger
                          onClick={() => {
                            setMenuOpen(false);
                            setMenuTarget(null);
                            setDialog("delete");
                          }}
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="mb-0.5 flex max-w-[58%] flex-wrap items-center justify-end gap-x-3 gap-y-1.5 text-[11.5px] font-medium text-white/60">
              {score && <span className="text-amber-300">★ {score.toFixed(1)}</span>}
              {detail.content_rating && (
                <span className="rounded border border-white/25 px-1.5 py-0.5 text-[10px] text-white/70">
                  {detail.content_rating}
                </span>
              )}
              {year && <span>{year}</span>}
              {detail.type === "TV" ? (
                <>
                  {(detail.number_of_seasons ?? seasons.length) > 0 && (
                    <span>{detail.number_of_seasons ?? seasons.length} 季</span>
                  )}
                  {(detail.local_number_of_episodes ?? 0) > 0 && (
                    <span>{detail.local_number_of_episodes} 集</span>
                  )}
                </>
              ) : (
                runtimeText(detail.runtime) && <span>{runtimeText(detail.runtime)}</span>
              )}
              {genreNames.map((name) => (
                <span key={name}>{name}</span>
              ))}
              {hasSpecs && (
                <span className="flex flex-wrap items-center justify-end gap-1.5">
                  {specs.resolutions.map((value) => (
                    <span
                      key={`res-${value}`}
                      className="rounded border border-white/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/80"
                    >
                      {resolutionLabel(value)}
                    </span>
                  ))}
                  {specs.hdr.map((value) => {
                    const meta = hdrMeta(value);
                    return (
                      <span
                        key={`hdr-${value}`}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                    );
                  })}
                  {specs.audio.map((value) => (
                    <span
                      key={`audio-${value}`}
                      className="rounded bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-200/90 ring-1 ring-inset ring-amber-300/20"
                    >
                      {AUDIO_LABEL[value] ?? value}
                    </span>
                  ))}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="relative z-10 space-y-10 px-10 pt-8">
        {/* 简介：从头图区移到内容区，避免过长把片名整块顶高 */}
        <section>
          <p className="whitespace-pre-line text-[12.5px] leading-6 text-white/60">
            {detail.overview || "暂无简介"}
          </p>
        </section>

        {/* 演职人员：始终显示 */}
        <section>
          <div className="mb-4 flex items-end justify-between">
            <div>
              <h2 className="text-[15px] font-semibold text-white/90">演职人员</h2>
              {cast.length > 0 && (
                <p className="mt-0.5 text-[11px] text-white/30">共 {cast.length} 位演员</p>
              )}
            </div>
          </div>

          {cast.length > 0 ? (
            <>
              <div
                className={
                  castExpanded
                    ? "flex flex-wrap gap-4 pb-2"
                    : "flex flex-nowrap gap-4 overflow-hidden pb-2 [mask-image:linear-gradient(to_right,#000_90%,transparent)]"
                }
              >
                {visibleCast.map((person, index) => (
                  <CastCard
                    key={person.person_guid || person.name || index}
                    person={person}
                  />
                ))}
              </div>
              {canExpandCast && (
                <div className="mt-4 flex justify-center">
                  <button
                    onClick={() => setCastExpanded((value) => !value)}
                    className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-5 py-2 text-[12px] font-medium text-white/70 transition hover:bg-white/[0.08] hover:text-white"
                  >
                    {castExpanded ? "收起" : `展开全部 ${cast.length} 位演员`}
                    <svg
                      viewBox="0 0 24 24"
                      className={`h-3.5 w-3.5 transition-transform ${castExpanded ? "rotate-180" : ""}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-10 text-center text-[12px] text-white/35">
              暂无演职人员信息
              {!tmdbOn && "，可在「设置 → TMDB 高清图」配置 API Key 后自动获取"}
            </div>
          )}
        </section>

        {/* 剧集 */}
        {detail.type === "TV" && (
          <section>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[15px] font-semibold text-white/90">剧集</h2>
              {seasons.length > 1 && (
                <span className="text-[11.5px] text-white/35">共 {seasons.length} 季</span>
              )}
            </div>

            {/* 多季剧集：先展示季卡片（官方 Web 同款），选中后再展示该季剧集 */}
            {seasons.length > 1 && (
              <div className="mb-7 grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-4">
                {seasons.map((season) => (
                  <SeasonCard
                    key={season.guid}
                    season={season}
                    active={season.guid === seasonGuid}
                    onClick={() => setSeasonGuid(season.guid)}
                    onAction={(kind) => {
                      setMenuTarget(season);
                      setDialog(kind);
                    }}
                  />
                ))}
              </div>
            )}

            {seasons.length > 1 && seasonGuid && (
              <div className="mb-3 text-[12px] text-white/40">
                {seasons.find((season) => season.guid === seasonGuid)?.title || "本季"} ·{" "}
                {episodesLoading ? "加载中…" : `共 ${episodes.length} 集`}
              </div>
            )}

            {episodesLoading ? (
              <GridSkeleton count={6} />
            ) : episodes.length > 0 ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(212px,1fr))] gap-4">
                {episodes.map((ep) => (
                  <EpisodeCard key={ep.guid} item={ep} onPlay={() => runPlay(ep.guid)} />
                ))}
              </div>
            ) : (
              <div className="py-10 text-center text-[12px] text-white/30">暂无剧集</div>
            )}
          </section>
        )}
      </div>

      {notice && (
        <div className="fixed bottom-5 left-1/2 z-[120] -translate-x-1/2 rounded-lg bg-emerald-500/15 px-4 py-2 text-[12px] text-emerald-200 backdrop-blur">
          {notice}
        </div>
      )}

      {error && (
        <div className="fixed bottom-5 left-1/2 z-[120] -translate-x-1/2 rounded-lg bg-red-500/15 px-4 py-2 text-[12px] text-red-200 backdrop-blur">
          {error}
        </div>
      )}

      {dialog === "manage" && (
        <ManageEpisodesDialog
          guid={seasonGuid || detail.guid}
          onClose={closeDialog}
          onDone={() => {
            closeDialog();
            showNotice("剧集修改已提交");
          }}
        />
      )}

      {dialog === "match" && (
        <MatchDialog
          detail={detail}
          seasonGuid={menuTarget ? menuTarget.guid : seasonGuid}
          initialSeason={menuTarget?.season_number}
          onClose={closeDialog}
          onDone={() => {
            closeDialog();
            showNotice("已提交手动匹配");
          }}
        />
      )}

      {dialog === "edit" && (
        <EditMetadataDialog
          guid={dialogItem.guid}
          poster={
            menuTarget
              ? firstImage(dialogItem.poster) || firstImage(dialogItem.posters) || ""
              : poster
          }
          fallback={{
            title: dialogItem.title || "",
            overview: dialogItem.overview || "",
            rating: Number(dialogItem.vote_average ?? 0),
          }}
          onClose={closeDialog}
          onSaved={(form) => {
            if (!menuTarget) {
              setDetail((current) =>
                current
                  ? {
                      ...current,
                      title: form.title,
                      overview: form.overview,
                      vote_average: Number(form.rating) || 0,
                    }
                  : current,
              );
            }
            closeDialog();
            showNotice("元数据已保存");
          }}
        />
      )}

      {dialog === "delete" && (
        <DeleteDialog
          title={dialogItem.title || ""}
          onClose={closeDialog}
          onConfirm={async (deleteFile) => {
            await api.itemDelete(dialogItem.guid, deleteFile);
            if (menuTarget) {
              closeDialog();
              showNotice("已删除");
              api
                .seasonList(detail.guid)
                .then((list) => setSeasons(list ?? []))
                .catch(() => {});
            } else {
              onNavigate({ name: "home" });
            }
          }}
        />
      )}

      {dialog === "unscrap" && (
        <ConfirmDialog
          title="解除匹配影片"
          content="解除后将清除该条目已匹配的元数据，确定继续？"
          confirmText="解除匹配"
          onClose={closeDialog}
          onConfirm={async () => {
            await api.scrapUnscrap(dialogItem.guid);
            closeDialog();
            showNotice("已解除匹配");
          }}
        />
      )}
    </div>
  );
}

function CastCard({ person }: { person: Person }) {
  const path = person.profile_path || person.avatar || "";
  const isData = path.startsWith("data:");
  const fetched = useImage(isData ? "" : path, 300);
  const avatar = isData ? path : fetched;
  const name = person.name || person.original_name || "未知";
  const role = person.role || person.character || "";
  return (
    <div className="w-[116px] shrink-0">
      <div className="aspect-[3/4] w-full overflow-hidden rounded-xl bg-white/[0.05] ring-1 ring-inset ring-white/[0.06]">
        {avatar ? (
          <img src={avatar} alt="" className="h-full w-full object-cover" draggable={false} />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[20px] font-semibold text-white/25">
            {name.slice(0, 1)}
          </div>
        )}
      </div>
      <div className="mt-2 line-clamp-1 text-[12px] font-medium text-white/80">{name}</div>
      {role && <div className="line-clamp-1 text-[10.5px] text-white/35">{role}</div>}
    </div>
  );
}

function MenuIcon({ name }: { name: string }) {
  const common = {
    className: "h-4 w-4",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
  } as const;
  switch (name) {
    case "episodes":
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M7 5v14M17 5v14M3 10h4M17 10h4" />
        </svg>
      );
    case "match":
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M10 13a5 5 0 007 0l2-2a5 5 0 00-7-7l-1 1" />
          <path d="M14 11a5 5 0 00-7 0l-2 2a5 5 0 007 7l1-1" />
        </svg>
      );
    case "unmatch":
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M10 13a5 5 0 007 0l1-1M14 11a5 5 0 00-7 0l-1 1" />
          <path d="M4 4l16 16" />
        </svg>
      );
    case "refresh":
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M20 12a8 8 0 10-2.3 5.7" />
          <path d="M20 5v6h-6" />
        </svg>
      );
    case "edit":
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M4 20h4l10-10-4-4L4 16v4z" />
          <path d="M13 5l4 4" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13" />
        </svg>
      );
  }
}

function MenuItem({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[12.5px] transition ${
        danger
          ? "text-red-300 hover:bg-red-500/10"
          : "text-white/75 hover:bg-white/[0.07] hover:text-white"
      }`}
    >
      <MenuIcon name={icon} />
      {label}
    </button>
  );
}

function Modal({
  title,
  children,
  footer,
  onClose,
  width = "max-w-[760px]",
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  width?: string;
}) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-6 backdrop-blur-sm">
      <div
        className={`flex max-h-[86vh] w-full ${width} flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#16171b] shadow-2xl shadow-black/60`}
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
          <h3 className="text-[15px] font-semibold text-white/90">{title}</h3>
          <button
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-white/50 transition hover:bg-white/[0.08] hover:text-white"
            aria-label="关闭"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-3 border-t border-white/[0.06] px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

function ConfirmDialog({
  title,
  content,
  confirmText,
  onClose,
  onConfirm,
}: {
  title: string;
  content: string;
  confirmText: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal
      title={title}
      onClose={onClose}
      width="max-w-[440px]"
      footer={
        <>
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-[12.5px] text-white/60 hover:text-white">
            取消
          </button>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await onConfirm();
              } catch (e) {
                setError(String(e));
                setBusy(false);
              }
            }}
            className="rounded-lg bg-white px-4 py-2 text-[12.5px] font-semibold text-black transition hover:bg-white/90 disabled:opacity-50"
          >
            {busy ? "处理中…" : confirmText}
          </button>
        </>
      }
    >
      <p className="text-[12.5px] leading-6 text-white/60">{content}</p>
      {error && <p className="mt-3 text-[11.5px] text-red-300">{error}</p>}
    </Modal>
  );
}

function DeleteDialog({
  title,
  onClose,
  onConfirm,
}: {
  title: string;
  onClose: () => void;
  onConfirm: (deleteFile: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (deleteFile: boolean) => {
    setBusy(true);
    setError("");
    try {
      await onConfirm(deleteFile);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title="删除"
      onClose={onClose}
      width="max-w-[460px]"
      footer={
        <>
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-[12.5px] text-white/60 hover:text-white">
            取消
          </button>
          <button
            disabled={busy}
            onClick={() => run(false)}
            className="rounded-lg border border-white/15 px-4 py-2 text-[12.5px] text-white/80 transition hover:bg-white/[0.08] disabled:opacity-50"
          >
            仅移除
          </button>
          <button
            disabled={busy}
            onClick={() => run(true)}
            className="rounded-lg bg-red-500 px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-red-500/90 disabled:opacity-50"
          >
            {busy ? "处理中…" : "移除并删除文件"}
          </button>
        </>
      }
    >
      <p className="text-[12.5px] leading-6 text-white/60">
        确定要删除《{title}》吗？删除后不可恢复。
      </p>
      {error && <p className="mt-3 text-[11.5px] text-red-300">{error}</p>}
    </Modal>
  );
}

function EditMetadataDialog({
  guid,
  poster,
  fallback,
  onClose,
  onSaved,
}: {
  guid: string;
  poster?: string | null;
  fallback: { title: string; overview: string; rating: number };
  onClose: () => void;
  onSaved: (form: { title: string; overview: string; rating: number }) => void;
}) {
  // poster 可能是 useImage / TMDB 返回的 data URL，不能再走一次拉图
  const isDataCover = Boolean(poster && poster.startsWith("data:"));
  const fetchedCover = useImage(isDataCover ? "" : poster || "", 400);
  const cover = isDataCover ? poster : fetchedCover;
  const [form, setForm] = useState(fallback);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [lockAll, setLockAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .itemEditDetail(guid)
      .then((value) => {
        setData(value);
        setForm({
          title: String(value.title ?? fallback.title),
          overview: String(value.overview ?? fallback.overview),
          rating: Number(value.rating ?? fallback.rating) || 0,
        });
      })
      .catch((e) => setError(String(e)));
  }, [guid]);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        ...(data ?? {}),
        item_guid: guid,
        title: form.title.trim(),
        overview: form.overview,
        rating: Number(form.rating) || 0,
      };
      if (lockAll) {
        for (const key of Object.keys(payload)) {
          if (key.endsWith("_locked")) payload[key] = true;
        }
      }
      await api.itemSaveEdit(payload);
      onSaved({ ...form, title: form.title.trim() });
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="编辑元数据"
      onClose={onClose}
      width="max-w-[680px]"
      footer={
        <>
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-[12.5px] text-white/60 hover:text-white">
            取消
          </button>
          <button
            disabled={busy}
            onClick={save}
            className="rounded-lg bg-white px-4 py-2 text-[12.5px] font-semibold text-black transition hover:bg-white/90 disabled:opacity-50"
          >
            {busy ? "保存中…" : "确定"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-4">
          <div className="w-[84px] shrink-0 overflow-hidden rounded-lg bg-white/[0.05] ring-1 ring-inset ring-white/[0.06]">
            {cover ? (
              <img src={cover} alt="" className="aspect-[2/3] w-full object-cover" draggable={false} />
            ) : (
              <div className="aspect-[2/3] w-full" />
            )}
          </div>
          <div className="flex-1 space-y-3">
            <div>
              <label className="mb-1.5 block text-[11.5px] text-white/40">标题</label>
              <input
                value={form.title}
                maxLength={200}
                onChange={(e) => setForm((value) => ({ ...value, title: e.target.value }))}
                className="w-full rounded-lg border border-white/10 px-3 py-2 text-[13px] outline-none focus:border-white/30"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[11.5px] text-white/40">评分</label>
              <input
                value={form.rating}
                type="number"
                min={0}
                max={10}
                step={0.1}
                onChange={(e) => setForm((value) => ({ ...value, rating: Number(e.target.value) }))}
                className="w-[120px] rounded-lg border border-white/10 px-3 py-2 text-[13px] outline-none focus:border-white/30"
              />
            </div>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-[11.5px] text-white/40">简介</label>
          <textarea
            value={form.overview}
            maxLength={5000}
            rows={6}
            onChange={(e) => setForm((value) => ({ ...value, overview: e.target.value }))}
            className="w-full resize-none rounded-lg border border-white/10 px-3 py-2 text-[12.5px] leading-6 outline-none focus:border-white/30"
          />
          <div className="mt-1 text-right text-[10.5px] text-white/25">
            {form.overview.length}/5000
          </div>
        </div>
        <label className="flex items-center gap-2 text-[12px] text-white/60">
          <input
            type="checkbox"
            checked={lockAll}
            onChange={(e) => setLockAll(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-transparent accent-white"
          />
          锁定全部数据（刷新元数据时不覆盖）
        </label>
        {error && <p className="text-[11.5px] text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}

function ManageEpisodesDialog({
  guid,
  onClose,
  onDone,
}: {
  guid: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [rows, setRows] = useState<Record<string, { season: string; episode: string }>>({});
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const [trimId, setTrimId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      api.mediaFiles(guid),
      api.itemEditDetail(guid).catch(() => null),
    ])
      .then(([list, edit]) => {
        const items = list ?? [];
        setFiles(items);
        setRows(
          Object.fromEntries(
            items.map((file) => [
              file.media_guid,
              {
                season: String(file.season_number ?? ""),
                episode: String(file.episode_number ?? ""),
              },
            ]),
          ),
        );
        setTrimId(String(edit?.trim_id ?? ""));
      })
      .catch((e) => setError(String(e)));
  }, [guid]);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const markedGuids = files.filter((file) => marked[file.media_guid]).map((file) => file.media_guid);
      if (markedGuids.length > 0) {
        await api.mediaBatchDelete(markedGuids, false);
      }
      const changed = files.filter((file) => {
        const row = rows[file.media_guid];
        if (!row) return false;
        return (
          row.season !== String(file.season_number ?? "") ||
          row.episode !== String(file.episode_number ?? "")
        );
      });
      if (changed.length > 0) {
        await api.scrapBatchRescrap({
          media_items: changed.map((file) => ({
            media_guid: file.media_guid,
            season_number: rows[file.media_guid]?.season ?? "",
            episode_number: rows[file.media_guid]?.episode ?? "",
            source: "trim_id",
            source_id: trimId,
          })),
        });
      }
      onDone();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="管理剧集"
      onClose={onClose}
      width="max-w-[900px]"
      footer={
        <>
          <span className="mr-auto text-[11.5px] text-white/35">
            全部文件 {files.length} · 即将移除 {Object.values(marked).filter(Boolean).length}
          </span>
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-[12.5px] text-white/60 hover:text-white">
            取消
          </button>
          <button
            disabled={busy}
            onClick={submit}
            className="rounded-lg bg-sky-500 px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-sky-500/90 disabled:opacity-50"
          >
            {busy ? "提交中…" : "确定"}
          </button>
        </>
      }
    >
      <div className="space-y-2.5">
        {files.length === 0 && !error && (
          <div className="py-10 text-center text-[12px] text-white/30">暂无媒体文件</div>
        )}
        {files.map((file, index) => {
          const row = rows[file.media_guid] ?? { season: "", episode: "" };
          return (
            <div
              key={file.media_guid}
              className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-white/25">{index + 1}</span>
                    <span className="line-clamp-1 text-[12.5px] text-white/80">{file.filename}</span>
                  </div>
                  <div className="mt-1 line-clamp-1 pl-5 text-[10.5px] text-white/30">
                    {file.file_path}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[11px] text-white/40">
                    季
                    <input
                      value={row.season}
                      onChange={(e) =>
                        setRows((value) => ({
                          ...value,
                          [file.media_guid]: { ...row, season: e.target.value },
                        }))
                      }
                      className="w-12 rounded border border-white/10 px-2 py-1 text-center text-[11.5px] outline-none focus:border-white/30"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-white/40">
                    集
                    <input
                      value={row.episode}
                      onChange={(e) =>
                        setRows((value) => ({
                          ...value,
                          [file.media_guid]: { ...row, episode: e.target.value },
                        }))
                      }
                      className="w-12 rounded border border-white/10 px-2 py-1 text-center text-[11.5px] outline-none focus:border-white/30"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-red-300/80">
                    <input
                      type="checkbox"
                      checked={Boolean(marked[file.media_guid])}
                      onChange={(e) =>
                        setMarked((value) => ({ ...value, [file.media_guid]: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 accent-red-400"
                    />
                    移除
                  </label>
                </div>
              </div>
            </div>
          );
        })}
        {error && <p className="text-[11.5px] text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}

function MatchDialog({
  detail,
  seasonGuid,
  initialSeason,
  onClose,
  onDone,
}: {
  detail: MediaItem;
  seasonGuid: string;
  initialSeason?: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [keyword, setKeyword] = useState(
    detail.tv_title || detail.original_title || detail.title || "",
  );
  const [season, setSeason] = useState(String(initialSeason ?? detail.season_number ?? 1));
  const [episode, setEpisode] = useState("");
  const [results, setResults] = useState<Record<string, unknown>[]>([]);
  const [selected, setSelected] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const search = async () => {
    setBusy(true);
    setError("");
    try {
      const data = await api.scrapSearch({
        source: "tmdb",
        source_keyword: keyword,
        lan: "zh-CN",
        item_guid: detail.guid,
      });
      setResults(Array.isArray(data) ? (data as Record<string, unknown>[]) : []);
      setSelected(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      const files = await api.mediaFiles(seasonGuid || detail.guid).catch(() => []);
      await api.scrapRescrap({
        item_guid: detail.guid,
        source_id: selected.source_id ?? selected.id,
        source: selected.source ?? "tmdb",
        type: detail.type,
        media_guids: (files ?? []).map((file) => file.media_guid),
        ...(detail.type === "TV"
          ? {
              season_number: Number(season) || 1,
              episode_number: Number(episode) || 0,
              scrap_tv_type: "season",
            }
          : {}),
      });
      onDone();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="手动匹配"
      onClose={onClose}
      width="max-w-[720px]"
      footer={
        <>
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-[12.5px] text-white/60 hover:text-white">
            取消
          </button>
          <button
            disabled={busy || !selected}
            onClick={confirm}
            className="rounded-lg bg-sky-500 px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-sky-500/90 disabled:opacity-40"
          >
            {busy ? "处理中…" : "确定"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
          <div className="text-[11px] text-white/35">当前条目</div>
          <div className="mt-1 text-[12.5px] text-white/80">{detail.title}</div>
        </div>

        <div>
          <label className="mb-1.5 block text-[11.5px] text-white/40">搜索片名</label>
          <div className="flex gap-2">
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") search();
              }}
              className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-[13px] outline-none focus:border-white/30"
              placeholder="输入影片名称"
            />
            <button
              onClick={search}
              disabled={busy || !keyword.trim()}
              className="rounded-lg border border-white/15 px-4 py-2 text-[12.5px] text-white/80 transition hover:bg-white/[0.08] disabled:opacity-40"
            >
              搜索
            </button>
          </div>
        </div>

        {detail.type === "TV" && (
          <div className="flex gap-4">
            <label className="flex items-center gap-2 text-[11.5px] text-white/40">
              季序号
              <input
                value={season}
                onChange={(e) => setSeason(e.target.value)}
                className="w-16 rounded-lg border border-white/10 px-3 py-1.5 text-center text-[12px] outline-none focus:border-white/30"
              />
            </label>
            <label className="flex items-center gap-2 text-[11.5px] text-white/40">
              集序号
              <input
                value={episode}
                onChange={(e) => setEpisode(e.target.value)}
                className="w-16 rounded-lg border border-white/10 px-3 py-1.5 text-center text-[12px] outline-none focus:border-white/30"
              />
            </label>
          </div>
        )}

        <div className="max-h-[280px] space-y-2 overflow-y-auto">
          {results.map((result, index) => {
            const title = String(result.title ?? result.name ?? "未知");
            const year = String(result.year ?? result.release_date ?? result.first_air_date ?? "");
            const active = selected === result;
            return (
              <button
                key={String(result.source_id ?? result.id ?? index)}
                onClick={() => setSelected(result)}
                className={`w-full rounded-xl border px-4 py-3 text-left transition ${
                  active
                    ? "border-sky-400/50 bg-sky-500/10"
                    : "border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.05]"
                }`}
              >
                <div className="text-[12.5px] text-white/85">{title}</div>
                <div className="mt-0.5 text-[10.5px] text-white/35">
                  {year}
                  {result.source ? ` · ${String(result.source)}` : ""}
                </div>
              </button>
            );
          })}
          {!busy && results.length === 0 && (
            <div className="py-8 text-center text-[11.5px] text-white/30">
              输入片名后点击搜索
            </div>
          )}
        </div>
        {error && <p className="text-[11.5px] text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}
