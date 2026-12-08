import { useEffect, useMemo, useState } from "react";
import {
  api,
  type HeroItem,
  type HomeData,
  type TmdbArtwork,
} from "../lib/ipc";
import type { Route } from "../lib/routes";
import { firstImage, metaLine } from "../lib/media";
import { useImage } from "../lib/useImage";
import { GridSkeleton, PosterCard } from "./cards";
import { PlayIcon } from "./icons";

/** 图片字段可能是单个路径或路径数组。 */
function imageList(value: unknown): string[] {
  if (typeof value === "string") return value ? [value] : [];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && Boolean(item));
  }
  return [];
}

interface Props {
  onNavigate: (route: Route) => void;
}

export default function HomePage({ onNavigate }: Props) {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [photo, setPhoto] = useState(0);
  const [paused, setPaused] = useState(false);
  const [edge, setEdge] = useState<"left" | "right" | null>(null);
  const [tmdbOn, setTmdbOn] = useState(false);
  const [artwork, setArtwork] = useState<Record<string, TmdbArtwork | null>>({});

  useEffect(() => {
    let cancelled = false;
    api
      .homeData()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    api
      .getTmdbSettings()
      .then((s) => {
        if (!cancelled) setTmdbOn(Boolean(s.hasKey));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const heroes = useMemo<HeroItem[]>(() => {
    if (data?.heroes && data.heroes.length > 0) return data.heroes;
    return data?.hero ? [data.hero] : [];
  }, [data]);

  const active = heroes[index] ?? null;
  const art = active ? artwork[active.guid] : null;

  useEffect(() => {
    if (index >= heroes.length) setIndex(0);
  }, [heroes.length, index]);

  const backdrops = useMemo(() => {
    if (!active) return [];
    const nas = imageList(active.backdrops);
    const tmdb = (art?.backdrops ?? []).filter(Boolean);
    const merged = [...nas, ...tmdb];
    if (merged.length > 0) return merged;
    const single = firstImage(active.backdrop) || firstImage(active.poster) || art?.backdrop;
    return single ? [single] : [];
  }, [active, art]);

  useEffect(() => {
    setPhoto(0);
  }, [active?.guid]);

  // 同一影片的多张背景图随机轮换
  useEffect(() => {
    if (heroes.length === 0 || paused || backdrops.length < 2) return;
    const timer = setInterval(() => {
      setPhoto((current) => {
        if (backdrops.length < 2) return current;
        let next = current;
        while (next === current) next = Math.floor(Math.random() * backdrops.length);
        return next;
      });
    }, 7000);
    return () => clearInterval(timer);
  }, [heroes.length, paused, backdrops.length]);

  // 影片自动轮播；左右按钮只负责切换影片
  useEffect(() => {
    if (heroes.length <= 1 || paused) return;
    const timer = setInterval(() => {
      setPhoto(0);
      setIndex((current) => (current + 1) % heroes.length);
    }, 24000);
    return () => clearInterval(timer);
  }, [heroes.length, paused]);

  // 当前轮播项优先请求 TMDB 高清背景图，失败则回退到服务器背景图
  useEffect(() => {
    if (!tmdbOn || !active) return;
    const key = active.guid;
    if (key in artwork) return;
    let cancelled = false;
    api
      .tmdbArtwork({
        title: active.originalTitle || active.title,
        originalTitle: active.originalTitle || undefined,
        year: active.year || undefined,
        mediaType: active.type === "TV" ? "tv" : "movie",
        imdbId: active.imdbId || undefined,
      })
      .then((value) => {
        if (!cancelled) setArtwork((prev) => ({ ...prev, [key]: value }));
      })
      .catch(() => {
        if (!cancelled) setArtwork((prev) => ({ ...prev, [key]: null }));
      });
    return () => {
      cancelled = true;
    };
  }, [active, tmdbOn, artwork]);

  const nasLogo = useImage(firstImage(active?.logo), 800);
  const logo = nasLogo || art?.logo;
  // 服务器图片走 fetch_image；TMDB 图已是 data URL，直接使用。
  const rawBackdrop = backdrops[photo] ?? null;
  const isDataBackdrop = Boolean(rawBackdrop?.startsWith("data:"));
  const nasBackdrop = useImage(isDataBackdrop ? null : rawBackdrop, 2560);
  const backdrop = (isDataBackdrop ? rawBackdrop : nasBackdrop) || art?.backdrop || "";

  const heroMeta = useMemo(
    () =>
      active
        ? metaLine({
            guid: active.guid,
            title: active.title,
            type: active.type,
            release_date: active.year ? `${active.year}-01-01` : "",
            vote_average: active.rating,
          })
        : "",
    [active],
  );

  async function play(guid: string) {
    setError("");
    try {
      await api.playMovie(guid);
    } catch (e) {
      setError(String(e));
    }
  }

  function nextSlide() {
    setPhoto(0);
    setIndex((index + 1) % heroes.length);
  }

  function prevSlide() {
    setPhoto(0);
    setIndex((index - 1 + heroes.length) % heroes.length);
  }

  const loading = !data && !error;

  return (
    <div className="relative min-h-full">
      <section
        className="relative h-screen min-h-[500px] w-full overflow-hidden"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        {backdrop ? (
          <img
            key={backdrop}
            src={backdrop}
            alt=""
            className="hero-fade absolute inset-0 h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#1e2230] via-[#121318] to-[#0b0b0d]" />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(90deg, rgba(5,5,7,.92) 0%, rgba(5,5,7,.64) 32%, rgba(5,5,7,.12) 62%, rgba(5,5,7,.35) 100%)",
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(0deg, #0b0b0d 0%, rgba(11,11,13,.9) 14%, rgba(11,11,13,.3) 38%, rgba(11,11,13,0) 58%)",
          }}
        />

        {heroes.length > 1 && (
          <>
            <div
              className="absolute left-0 top-[24%] z-20 h-[44%] w-[13%] min-w-[84px]"
              onMouseEnter={() => setEdge("left")}
              onMouseLeave={() => setEdge(null)}
            >
              <button
                onClick={prevSlide}
                aria-label="上一张"
                className={`absolute left-5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white/80 backdrop-blur transition duration-200 hover:bg-black/70 hover:text-white ${
                  edge === "left" ? "opacity-100" : "pointer-events-none opacity-0"
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </button>
            </div>
            <div
              className="absolute right-0 top-[24%] z-20 h-[44%] w-[13%] min-w-[84px]"
              onMouseEnter={() => setEdge("right")}
              onMouseLeave={() => setEdge(null)}
            >
              <button
                onClick={nextSlide}
                aria-label="下一张"
                className={`absolute right-5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white/80 backdrop-blur transition duration-200 hover:bg-black/70 hover:text-white ${
                  edge === "right" ? "opacity-100" : "pointer-events-none opacity-0"
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </button>
            </div>
          </>
        )}

        <div className="absolute inset-x-0 bottom-0 z-10 px-10 pb-6">
          <div className="max-w-[620px] pb-6">
            {logo ? (
              <img
                src={logo}
                alt={active?.title ?? ""}
                draggable={false}
                className="w-auto max-w-[min(520px,70vw)] object-contain object-left drop-shadow-[0_6px_30px_rgba(0,0,0,.65)]"
                style={{ maxHeight: "clamp(70px, 13vh, 120px)" }}
              />
            ) : (
              <h1
                className="font-black leading-[1.05] tracking-tight text-white drop-shadow-[0_6px_30px_rgba(0,0,0,.6)]"
                style={{ fontSize: "clamp(32px, 5.4vh, 46px)" }}
              >
                {active?.title ?? "探索你的影视库"}
              </h1>
            )}
            {(heroMeta || active?.subtitle) && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] font-medium text-white/65">
                {active?.subtitle && <span>{active.subtitle}</span>}
                {heroMeta && <span>{heroMeta}</span>}
              </div>
            )}
            {active?.overview && (
              <p className="mt-3 line-clamp-3 max-w-[560px] text-[13.5px] leading-6 text-white/75">
                {active.overview}
              </p>
            )}
            <div className="mt-6 flex items-center gap-3">
              {active?.playGuid ? (
                <>
                  <button
                    onClick={() => play(active.playGuid)}
                    className="flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-[13px] font-semibold text-black transition hover:bg-white/90"
                  >
                    <PlayIcon className="h-4 w-4" />
                    {active.progress > 0 ? "继续播放" : "播放"}
                  </button>
                  <button
                    onClick={() => onNavigate({ name: "detail", guid: active.guid })}
                    className="rounded-full border border-white/20 bg-white/[0.08] px-6 py-2.5 text-[13px] font-medium text-white/90 backdrop-blur transition hover:bg-white/[0.16]"
                  >
                    详情
                  </button>
                </>
              ) : active ? (
                <button
                  onClick={() => onNavigate({ name: "detail", guid: active.guid })}
                  className="rounded-full bg-white px-6 py-2.5 text-[13px] font-semibold text-black transition hover:bg-white/90"
                >
                  查看详情
                </button>
              ) : (
                <button
                  onClick={() => onNavigate({ name: "library" })}
                  className="rounded-full bg-white px-6 py-2.5 text-[13px] font-semibold text-black transition hover:bg-white/90"
                >
                  浏览媒体库
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="px-10 pb-14 pt-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-baseline gap-3">
            <h2 className="text-[15px] font-semibold text-white/90">最近添加</h2>
            <span className="text-[11px] text-white/30">新入库的影片与剧集</span>
          </div>
          <button
            onClick={() => onNavigate({ name: "library" })}
            className="text-[11px] text-white/45 transition hover:text-white/80"
          >
            查看全部
          </button>
        </div>

        {loading ? (
          <GridSkeleton count={10} />
        ) : data && data.recent.length > 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-4 gap-y-7">
            {data.recent.map((item) => (
              <PosterCard
                key={item.guid}
                item={{
                  guid: item.guid,
                  title: item.title,
                  type: item.type,
                  poster: item.poster,
                  release_date: item.year ? `${item.year}-01-01` : "",
                  vote_average: item.rating,
                }}
                onNavigate={onNavigate}
                onOpen={() => onNavigate({ name: "detail", guid: item.guid })}
              />
            ))}
          </div>
        ) : (
          <div className="py-16 text-center text-[13px] text-white/35">
            媒体库还没有内容
          </div>
        )}
      </section>

      {error && (
        <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-red-500/15 px-4 py-2 text-[12px] text-red-200 backdrop-blur">
          {error}
        </div>
      )}
    </div>
  );
}
