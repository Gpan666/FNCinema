import type { ReactNode } from "react";
import type { ContinueItem, MediaItem } from "../lib/ipc";
import { useAppearance } from "../lib/appearance";
import { episodeTag, metaLine, progressOf, ratingOf, TYPE_LABEL } from "../lib/media";
import { useImage } from "../lib/useImage";

export function PosterCard({
  item,
  onOpen,
  width = 600,
  showMeta = true,
}: {
  item: MediaItem;
  onOpen: () => void;
  width?: number;
  showMeta?: boolean;
}) {
  const appearance = useAppearance();
  const src = useImage(item.poster, width);
  const score = ratingOf(item.vote_average);
  const meta = metaLine(item);
  return (
    <button onClick={onOpen} className="group w-full text-left" title={item.title}>
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-white/[0.04] ring-1 ring-inset ring-white/5">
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
        {score && appearance.rating && (
          <span className="poster-rating absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 backdrop-blur">
            ★ {score.toFixed(1)}
          </span>
        )}
        {item.watched && appearance.watched ? (
          <span className="poster-watched absolute bottom-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white/85 backdrop-blur">
            已看
          </span>
        ) : null}
        {item.media_stream?.resolutions?.[0] && appearance.resolution ? (
          <span className="poster-resolution absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white/75 backdrop-blur">
            {item.media_stream.resolutions[0]}
          </span>
        ) : null}
        {item.type && item.type !== "TV" && item.type !== "Movie" && (
          <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white/80 backdrop-blur">
            {TYPE_LABEL[item.type] ?? item.type}
          </span>
        )}
      </div>
      <div className="mt-2 line-clamp-1 text-[13px] font-medium text-white/90">
        {item.title}
      </div>
      {showMeta && meta && (
        <div className="mt-0.5 line-clamp-1 text-[11.5px] font-medium text-white/50">{meta}</div>
      )}
    </button>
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
