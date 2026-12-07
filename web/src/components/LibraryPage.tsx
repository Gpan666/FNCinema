import { useEffect, useState } from "react";
import { api, onProgress, type PlayStatus } from "../lib/ipc";

interface MediaItem {
  guid: string;
  name?: string;
  title?: string;
  type?: string;
}

export default function LibraryPage() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<PlayStatus | null>(null);

  useEffect(() => {
    api
      .listItems("")
      .then((data) => {
        const arr = (data as { items?: MediaItem[]; list?: MediaItem[] })?.items
          ?? (data as { list?: MediaItem[] })?.list
          ?? [];
        setItems(arr);
      })
      .catch((e) => setError(String(e)));

    const unlisten = onProgress((status) => {
      setProgress(status);
      api.reportProgress(status).catch(console.error);
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  function play(item: MediaItem) {
    api.play([item.guid], 0).catch((e) => setError(String(e)));
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between px-6 py-4">
        <h2 className="text-xl font-medium">媒体库</h2>
        {progress && (
          <span className="text-xs opacity-60">
            播放 {progress.itemGuid} · {progress.percentage}%
          </span>
        )}
      </header>

      {error && <p className="px-6 text-sm text-red-400">{error}</p>}

      <div className="grid flex-1 grid-cols-fill-180 gap-4 overflow-auto px-6 pb-6">
        {items.map((item) => (
          <button
            key={item.guid}
            onClick={() => play(item)}
            className="flex h-40 flex-col justify-end rounded-xl border border-white/10 bg-white/5 p-4 text-left transition hover:border-sky-500 hover:bg-white/10"
          >
            <span className="text-sm font-medium">{item.name ?? item.title ?? item.guid}</span>
            <span className="text-xs opacity-50">{item.type ?? "媒体"}</span>
          </button>
        ))}
        {items.length === 0 && !error && (
          <p className="col-span-full text-center text-sm opacity-50">媒体库为空</p>
        )}
      </div>
    </div>
  );
}
