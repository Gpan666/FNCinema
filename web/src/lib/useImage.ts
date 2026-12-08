import { useEffect, useState } from "react";
import { api } from "./ipc";

const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

/** 通过 Rust 侧带 token 拉图并缓存为 data URL；同一路径+宽度只请求一次。 */
export function useImage(path?: string | null, width = 400) {
  const key = path ? `${path}@${width}` : "";
  const [src, setSrc] = useState(() => (key ? cache.get(key) ?? "" : ""));

  useEffect(() => {
    if (!key || !path) {
      setSrc("");
      return;
    }
    const cached = cache.get(key);
    if (cached) {
      setSrc(cached);
      return;
    }
    let alive = true;
    let task = inflight.get(key);
    if (!task) {
      task = api
        .fetchImage(path, width)
        .then((url) => {
          cache.set(key, url);
          return url;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, task);
    }
    task
      .then((url) => {
        if (alive) setSrc(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, path, width]);

  return src;
}
