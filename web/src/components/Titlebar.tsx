import { api } from "../lib/ipc";

export default function Titlebar() {
  return (
    <div className="titlebar flex h-11 shrink-0 items-center justify-between border-b border-white/10 px-4">
      <div className="flex items-center gap-2 text-sm">
        <span className="inline-block h-3 w-3 rounded-sm bg-sky-500" />
        <span>FNCinema</span>
      </div>
      <div className="flex items-center gap-1">
        <button
          onClick={api.minimizeWindow}
          className="h-8 w-11 rounded text-lg leading-none hover:bg-white/10"
          aria-label="最小化"
        >
          −
        </button>
        <button
          onClick={api.maximizeWindow}
          className="h-8 w-11 rounded text-sm hover:bg-white/10"
          aria-label="最大化"
        >
          □
        </button>
        <button
          onClick={api.closeWindow}
          className="h-8 w-11 rounded text-lg leading-none hover:bg-red-500/80"
          aria-label="关闭"
        >
          ×
        </button>
      </div>
    </div>
  );
}
