import { useEffect, useState } from "react";
import { api, type LibraryInfo, type MediaItem } from "../lib/ipc";
import type { Route } from "../lib/routes";
import { EmptyState, GridSkeleton, PosterCard } from "./cards";

interface Props {
  ancestorGuid?: string;
  title?: string;
  onNavigate: (route: Route) => void;
}

export default function LibraryPage({ ancestorGuid, title, onNavigate }: Props) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [libraries, setLibraries] = useState<LibraryInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .libraryList()
      .then((data) => {
        if (!cancelled) setLibraries(data.libraries ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    api
      .libraryItems(ancestorGuid)
      .then((data) => {
        if (cancelled) return;
        // ancestor_guid 过滤会连同剧集一起返回，这里只保留顶层影片/剧集
        const list = (data.list ?? []).filter((item) =>
          ["TV", "Movie", "Video"].includes(item.type),
        );
        setItems(list);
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
  }, [ancestorGuid]);

  return (
    <div className="px-10 pb-16 pt-[76px]">
      <header className="mb-5">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] font-bold tracking-tight text-white/95">
            {title ?? "媒体库"}
          </h1>
          <span className="text-[12px] text-white/30">{items.length} 部</span>
        </div>
        <p className="mt-1.5 text-[12.5px] text-white/35">
          {ancestorGuid ? "该分类下的全部影片与剧集" : "媒体库中的全部影片与剧集"}
        </p>
      </header>

      <div className="no-scrollbar mb-7 flex gap-2 overflow-x-auto pb-1">
        <button
          onClick={() => onNavigate({ name: "library" })}
          className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] transition ${
            !ancestorGuid
              ? "bg-white text-black"
              : "bg-white/[0.06] text-white/50 hover:bg-white/[0.12] hover:text-white/80"
          }`}
        >
          全部
        </button>
        {libraries.map((lib) => (
          <button
            key={lib.guid}
            onClick={() =>
              onNavigate({ name: "library", guid: lib.guid, title: lib.title })
            }
            className={`flex shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px] transition ${
              ancestorGuid === lib.guid
                ? "bg-white text-black"
                : "bg-white/[0.06] text-white/50 hover:bg-white/[0.12] hover:text-white/80"
            }`}
          >
            {lib.title}
            <span
              className={`text-[10px] ${
                ancestorGuid === lib.guid ? "text-black/45" : "text-white/25"
              }`}
            >
              {lib.count ?? 0}
            </span>
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-5 rounded-lg bg-red-500/10 px-4 py-2.5 text-[12px] text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <GridSkeleton count={14} />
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
          title="这个媒体库还是空的"
          hint="在飞牛影视管理端完成扫描与刮削后，内容会自动出现在这里。"
        />
      )}
    </div>
  );
}
