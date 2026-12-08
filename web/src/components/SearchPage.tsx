import { useEffect, useRef, useState } from "react";
import { api, type MediaItem } from "../lib/ipc";
import type { Route } from "../lib/routes";
import { EmptyState, GridSkeleton, PosterCard } from "./cards";
import { SearchIcon } from "./icons";

interface Props {
  onNavigate: (route: Route) => void;
}

export default function SearchPage({ onNavigate }: Props) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const keyword = q.trim();
    if (!keyword) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .searchItems(keyword)
        .then((list) => {
          if (cancelled) return;
          const filtered = (list ?? []).filter((item) =>
            ["TV", "Movie", "Episode", "Video", "Season"].includes(item.type),
          );
          setItems(filtered);
          setLoading(false);
        })
        .catch((e) => {
          if (cancelled) return;
          setError(String(e));
          setLoading(false);
        });
    }, 320);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q]);

  return (
    <div className="px-10 pb-16 pt-[72px]">
      <div className="mx-auto max-w-[900px]">
        <div className="mb-8 flex items-center gap-3 rounded-2xl bg-white/[0.05] px-5 py-3.5 ring-1 ring-inset ring-white/[0.06]">
          <SearchIcon className="h-5 w-5 shrink-0 text-white/35" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索影片、剧集、演员…"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-white/90 outline-none placeholder:text-white/30"
          />
          {q && (
            <button
              onClick={() => setQ("")}
              className="rounded px-2 py-1 text-[11px] text-white/35 transition hover:bg-white/[0.08] hover:text-white/70"
            >
              清空
            </button>
          )}
        </div>

        {error && (
          <div className="mb-5 rounded-lg bg-red-500/10 px-4 py-2.5 text-[12px] text-red-300">
            {error}
          </div>
        )}

        {!q.trim() ? (
          <div className="pt-10 text-center">
            <div className="text-[13px] text-white/40">输入关键词开始搜索</div>
            <div className="mt-2 text-[11.5px] text-white/25">
              支持影片名、剧集名、演员名，输入后自动搜索
            </div>
          </div>
        ) : loading ? (
          <GridSkeleton count={10} />
        ) : items.length > 0 ? (
          <>
            <div className="mb-4 text-[12px] text-white/35">
              找到 {items.length} 个结果
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-4 gap-y-8">
              {items.map((item) => (
                <PosterCard
                  key={item.guid}
                  item={item}
                  onNavigate={onNavigate}
                  onOpen={() => onNavigate({ name: "detail", guid: item.guid })}
                />
              ))}
            </div>
          </>
        ) : (
          <EmptyState
            title={`没有找到「${q.trim()}」`}
            hint="换个关键词试试，或者检查影片是否已完成刮削。"
          />
        )}
      </div>
    </div>
  );
}
