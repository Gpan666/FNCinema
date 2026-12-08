import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type ContinueItem, type MediaItem } from "../lib/ipc";
import type { Route } from "../lib/routes";
import { useAppearance } from "../lib/appearance";
import { episodeTag, progressOf, ratingOf, TYPE_LABEL, yearOf } from "../lib/media";
import { useImage } from "../lib/useImage";
import { EyeIcon, MoreIcon, PlayIcon } from "./icons";

type PosterDialog = "match" | "edit" | "delete" | "unscrap";

function MenuItem({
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

export function PosterCard({
  item,
  onOpen,
  onNavigate,
  width = 600,
  showMeta = true,
}: {
  item: MediaItem;
  onOpen: () => void;
  onNavigate?: (route: Route) => void;
  width?: number;
  showMeta?: boolean;
}) {
  const appearance = useAppearance();
  const src = useImage(item.poster, width);
  const score = ratingOf(item.vote_average);
  // 海报下方信息行：年份 / 类型 / 评分 分别受外观设置控制
  const metaParts: string[] = [];
  const year = yearOf(item);
  if (appearance.year && year) metaParts.push(year);
  if (appearance.type && item.type) metaParts.push(TYPE_LABEL[item.type] ?? item.type);
  if (appearance.rating && score) metaParts.push(`★ ${score.toFixed(1)}`);
  const meta = metaParts.join(" · ");
  const [watched, setWatched] = useState(Boolean(item.watched ?? item.is_watched));
  const [busy, setBusy] = useState<"play" | "watched" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [note, setNote] = useState("");
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setWatched(Boolean(item.watched ?? item.is_watched));
  }, [item.guid, item.watched, item.is_watched]);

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
      await api.playMovie(item.guid);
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
      await api.itemWatched(item.guid, next);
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
      await api.itemRefresh(item.guid);
      notify("已提交元数据刷新");
    } catch (e) {
      notify(String(e));
    }
  }

  function openDialog(kind: PosterDialog) {
    setMenuOpen(false);
    if (onNavigate) {
      onNavigate({ name: "detail", guid: item.guid, dialog: kind });
    } else {
      onOpen();
    }
  }

  return (
    <div
      ref={cardRef}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen();
      }}
      className="group relative w-full cursor-pointer text-left outline-none"
      title={item.title}
    >
      <div className="relative aspect-[2/3] w-full rounded-xl bg-white/[0.04] ring-1 ring-inset ring-white/5">
        <div className="absolute inset-0 overflow-hidden rounded-xl">
          {src ? (
            <img
              src={src}
              alt=""
              className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
              draggable={false}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center px-3 text-center text-xs text-white/30">
              {item.title || "暂无海报"}
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent opacity-0 transition group-hover:opacity-100" />
        </div>

        {score && appearance.rating && (
          <span className="poster-rating absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 backdrop-blur">
            ★ {score.toFixed(1)}
          </span>
        )}
        {watched && appearance.watched ? (
          <span className="poster-watched absolute bottom-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white/85 backdrop-blur transition group-hover:opacity-0">
            已看
          </span>
        ) : null}
        {item.media_stream?.resolutions?.[0] && appearance.resolution ? (
          <span className="poster-resolution absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white/75 backdrop-blur transition group-hover:opacity-0">
            {item.media_stream.resolutions[0]}
          </span>
        ) : null}
        {item.type && item.type !== "TV" && item.type !== "Movie" && (
          <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white/80 backdrop-blur">
            {TYPE_LABEL[item.type] ?? item.type}
          </span>
        )}

        {/* 悬停操作：播放 / 观看标记 / 三点菜单 */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:pointer-events-auto group-hover:opacity-100">
          <button
            type="button"
            aria-label="播放"
            title="播放"
            onClick={(e) => {
              e.stopPropagation();
              play();
            }}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/25 backdrop-blur transition hover:bg-black/70"
          >
            {busy === "play" ? (
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            ) : (
              <PlayIcon className="ml-0.5 h-5 w-5" />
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
              aria-label={watched ? "标记为未看" : "标记为已看"}
              title={watched ? "标记为未看" : "标记为已看"}
              onClick={(e) => {
                e.stopPropagation();
                toggleWatched();
              }}
              className={`flex h-8 w-8 items-center justify-center rounded-full ring-1 backdrop-blur transition ${
                watched
                  ? "bg-sky-500/85 text-white ring-sky-300/40 hover:bg-sky-500"
                  : "bg-black/55 text-white/85 ring-white/20 hover:bg-black/75 hover:text-white"
              }`}
            >
              {busy === "watched" ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              ) : (
                <EyeIcon className="h-4 w-4" />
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
            className={`flex h-8 w-8 items-center justify-center rounded-full ring-1 backdrop-blur transition ${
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
            className="absolute bottom-11 right-1 z-30 w-[168px] rounded-xl border border-white/10 bg-[#202229]/95 p-1.5 shadow-2xl backdrop-blur"
            onClick={(e) => e.stopPropagation()}
          >
            <MenuItem
              label="手动匹配影片"
              onClick={() => openDialog("match")}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="m4 20 4.5-1 9.8-9.8a2 2 0 0 0-2.8-2.8L5.7 16.2 4 20z" />
                  <path d="M14 7.5l2.5 2.5" />
                </svg>
              }
            />
            <MenuItem
              label="解除匹配影片"
              onClick={() => openDialog("unscrap")}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M4 4l16 16" />
                  <path d="M9.5 5.5A6.5 6.5 0 0 1 20 12c-.4.9-1.2 1.9-2.2 2.8" />
                  <path d="M6.1 7.6C4.6 8.9 3.5 10.5 3 12a6.5 6.5 0 0 0 10.9 3.1" />
                </svg>
              }
            />
            <div className="my-1 h-px bg-white/10" />
            <MenuItem
              label="刷新元数据"
              onClick={refreshMeta}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M20 11a8 8 0 1 0-2.3 6.3" />
                  <path d="M20 4v6h-6" />
                </svg>
              }
            />
            <MenuItem
              label="编辑元数据"
              onClick={() => openDialog("edit")}
              icon={
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
                  <path d="M8 8.5h8M8 12h8M8 15.5h5" />
                </svg>
              }
            />
            <div className="my-1 h-px bg-white/10" />
            <MenuItem
              danger
              label="删除"
              onClick={() => openDialog("delete")}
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
      <div className="mt-2 line-clamp-1 text-[13px] font-medium text-white/90">
        {item.title}
      </div>
      {showMeta && meta && (
        <div className="mt-0.5 line-clamp-1 text-[11.5px] font-medium text-white/50">{meta}</div>
      )}
    </div>
  );
}

export function ContinueCard({
  item,
  onPlay,
  onDetail,
}: {
  item: ContinueItem;
  onPlay: () => void;
  onDetail?: () => void;
}) {
  const src = useImage(item.poster, 800);
  const progress = Math.max(0, Math.min(100, Math.round(item.progress)));
  const tag = episodeTag({
    season_number: item.seasonNumber,
    episode_number: item.episodeNumber,
  });
  return (
    <div
      className="group relative aspect-video w-[252px] shrink-0 cursor-pointer overflow-hidden rounded-xl bg-white/[0.04] ring-1 ring-inset ring-white/5"
      onClick={onPlay}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter") onPlay();
      }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.05]"
          draggable={false}
        />
      ) : (
        <div className="absolute inset-0 animate-pulse bg-white/[0.06]" />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
      <div className="absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur">
          <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5" fill="currentColor">
            <path d="M8 5.5v13l11-6.5-11-6.5z" />
          </svg>
        </span>
      </div>
      {tag && (
        <span className="absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-white/90 backdrop-blur">
          {tag}
        </span>
      )}
      <div className="absolute inset-x-0 bottom-0 p-3">
        <div className="line-clamp-1 text-[13px] font-semibold text-white">{item.title}</div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-white/65">
          <span className="line-clamp-1">{item.subtitle || `已看 ${progress}%`}</span>
          {item.subtitle && <span className="shrink-0">{progress}%</span>}
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15">
        <div className="h-full bg-white/90" style={{ width: `${progress}%` }} />
      </div>
      {onDetail && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDetail();
          }}
          className="absolute right-2 bottom-2 rounded-full bg-black/55 px-2.5 py-1 text-[10px] text-white/80 opacity-0 backdrop-blur transition hover:bg-black/75 hover:text-white group-hover:opacity-100"
        >
          详情
        </button>
      )}
    </div>
  );
}

export function EpisodeCard({
  item,
  onPlay,
}: {
  item: MediaItem;
  onPlay: () => void;
}) {
  const src = useImage(item.poster, 600);
  const progress = progressOf(item);
  const number = item.episode_number ?? 0;
  return (
    <button
      onClick={onPlay}
      className="group w-full text-left"
      title={item.title}
    >
      <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-white/[0.04] ring-1 ring-inset ring-white/5">
        {src ? (
          <img
            src={src}
            alt=""
            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
            draggable={false}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-white/30">
            {number ? `第 ${number} 集` : item.title}
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/0 to-transparent" />
        <div className="absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur">
            <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4" fill="currentColor">
              <path d="M8 5.5v13l11-6.5-11-6.5z" />
            </svg>
          </span>
        </div>
        <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white/85 backdrop-blur">
          {number ? `第 ${number} 集` : "剧集"}
        </span>
        {progress > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
            <div className="h-full bg-white/90" style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>
      <div className="mt-2 line-clamp-1 text-[12px] font-medium text-white/85">
        {item.title || `第 ${number} 集`}
      </div>
      {item.overview && (
        <div className="mt-0.5 line-clamp-2 text-[11.5px] leading-4 text-white/50">
          {item.overview}
        </div>
      )}
    </button>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.04] text-white/25">
        <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 9h18M8 4v5" />
        </svg>
      </div>
      <div className="text-sm font-medium text-white/75">{title}</div>
      {hint && <div className="mt-1 max-w-sm text-xs leading-5 text-white/35">{hint}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-7">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i}>
          <div className="aspect-[2/3] w-full animate-pulse rounded-xl bg-white/[0.05]" />
          <div className="mt-2 h-3 w-3/4 animate-pulse rounded bg-white/[0.05]" />
          <div className="mt-1.5 h-2.5 w-1/2 animate-pulse rounded bg-white/[0.04]" />
        </div>
      ))}
    </div>
  );
}
