import { useEffect, useState } from "react";
import { api, type MediaItem } from "../lib/ipc";
import type { Route } from "../lib/routes";
import { EmptyState, GridSkeleton, PosterCard } from "./cards";

interface Props {
  onNavigate: (route: Route) => void;
}

export default function FavoritesPage({ onNavigate }: Props) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .favoriteList()
      .then((list) => {
        if (cancelled) return;
        setItems(list ?? []);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String(e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="px-10 pb-16 pt-[72px]">
      <header className="mb-7 flex items-baseline gap-3">
        <h1 className="text-[26px] font-bold tracking-tight text-white/95">我的收藏</h1>
        <span className="text-[12px] text-white/30">{items.length} 部</span>
      </header>

      {error && (
        <div className="mb-5 rounded-lg bg-red-500/10 px-4 py-2.5 text-[12px] text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <GridSkeleton count={10} />
      ) : items.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(152px,1fr))] gap-x-4 gap-y-8">
          {items.map((item) => (
            <PosterCard
              key={item.guid}
              item={item}
              onNavigate={onNavigate}
              onOpen={() => onNavigate({ name: "detail", guid: item.guid })}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          title="还没有收藏"
          hint="在影片详情页点击爱心，即可把喜欢的影片加入收藏。"
        />
      )}
    </div>
  );
}
