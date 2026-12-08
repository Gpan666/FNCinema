import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { api } from "../lib/ipc";
import {
  resolveLight,
  setAppearance,
  useAppearance,
  useSystemDark,
} from "../lib/appearance";
import type { Route } from "../lib/routes";
import {
  ChevronLeftIcon,
  HeartIcon,
  HomeIcon,
  LibraryIcon,
  LogoutIcon,
  SearchIcon,
} from "./icons";

interface Props {
  route: Route;
  children: ReactNode;
  onNavigate: (route: Route) => void;
  onBack: () => void;
  canBack: boolean;
  onLogout: () => void;
}

export default function Shell({
  route,
  children,
  onNavigate,
  onBack,
  canBack,
  onLogout,
}: Props) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onNavigate({ name: "search" });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNavigate]);

  const appearance = useAppearance();
  const systemDark = useSystemDark();
  const light = resolveLight(appearance, systemDark);
  // 首页保持电影感深色，不参与浅色反相；但顶部按钮状态仍需随主题切换
  const lightActive = light && route.name !== "home";

  return (
    <div className="app-root relative h-full w-full bg-[#0b0b0d] text-white">
      <TopBar
        route={route}
        canBack={canBack}
        onBack={onBack}
        onNavigate={onNavigate}
        onLogout={onLogout}
        light={light}
      />
      <div
        className={`app-surface h-full overflow-y-auto bg-[#0b0b0d] ${
          lightActive ? "theme-light" : ""
        }`}
      >
        {children}
      </div>
    </div>
  );
}

function TopBar({
  route,
  canBack,
  onBack,
  onNavigate,
  onLogout,
  light,
}: {
  route: Route;
  canBack: boolean;
  onBack: () => void;
  onNavigate: (route: Route) => void;
  onLogout: () => void;
  light: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [account, setAccount] = useState("");
  const rippling = useRef(false);
  // 顶栏自身同样在首页保持深色，仅图标随主题状态变化
  const barLight = light && route.name !== "home";

  /** 主题切换：View Transition 圆形揭示，从按钮位置平滑扩散，不做整屏遮罩或亮度变化。 */
  function toggleTheme(event: MouseEvent<HTMLButtonElement>) {
    if (rippling.current) return;
    const next = light ? "dark" : "light";
    const rect = event.currentTarget.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    rippling.current = true;
    window.setTimeout(() => {
      rippling.current = false;
    }, 800);

    const doc = document as Document & {
      startViewTransition?: (callback: () => void) => { ready: Promise<void> };
    };
    if (!doc.startViewTransition) {
      setAppearance({ theme: next });
      return;
    }
    const transition = doc.startViewTransition(() => {
      flushSync(() => setAppearance({ theme: next }));
    });
    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 560,
            easing: "cubic-bezier(.22,1,.36,1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {});
  }

  useEffect(() => {
    api
      .getSavedConfig()
      .then((cfg) => setAccount(cfg.account ?? ""))
      .catch(() => {});
  }, []);

  return (
    <div
      className={`app-surface titlebar absolute inset-x-0 top-0 z-40 flex h-14 items-center gap-2 bg-[#0b0b0d] px-4 ${
        barLight ? "theme-light" : ""
      }`}
      style={{
        background:
          "linear-gradient(180deg, rgba(4,4,6,.78) 0%, rgba(4,4,6,.34) 66%, rgba(4,4,6,0) 100%)",
      }}
    >
      {canBack && (
        <button
          onClick={onBack}
          className="flex h-8 w-8 items-center justify-center rounded-full text-white/65 transition hover:bg-white/10 hover:text-white"
          aria-label="返回"
        >
          <ChevronLeftIcon className="h-[18px] w-[18px]" />
        </button>
      )}

      <button
        onClick={() => onNavigate({ name: "home" })}
        className="flex shrink-0 items-center gap-2 pr-1"
        aria-label="首页"
      >
        <span className="flex h-7 w-7 shrink-0 items-center overflow-hidden rounded-lg">
          <img
            src="/login/logo.png"
            alt="FNCinema"
            draggable={false}
            className="h-full w-auto max-w-none"
          />
        </span>
      </button>

      <nav className="flex items-center gap-0.5">
        <TopNav
          active={route.name === "home"}
          icon={<HomeIcon className="h-[17px] w-[17px]" />}
          label="首页"
          onClick={() => onNavigate({ name: "home" })}
        />
        <TopNav
          active={route.name === "library"}
          icon={<LibraryIcon className="h-[17px] w-[17px]" />}
          label="媒体库"
          onClick={() => onNavigate({ name: "library" })}
        />
        <TopNav
          active={route.name === "favorites"}
          icon={<HeartIcon className="h-[17px] w-[17px]" />}
          label="收藏"
          onClick={() => onNavigate({ name: "favorites" })}
        />
        <TopNav
          active={route.name === "settings"}
          icon={
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-[17px] w-[17px]"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.87a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.2.6.7 1.03 1.35 1.1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
            </svg>
          }
          label="设置"
          onClick={() => onNavigate({ name: "settings" })}
        />
        <button
          onClick={toggleTheme}
          className="ml-1 flex h-8 w-8 items-center justify-center rounded-full text-white/60 transition hover:bg-white/[0.07] hover:text-white"
          title={light ? "切换深色模式" : "切换浅色模式"}
          aria-label={light ? "切换深色模式" : "切换浅色模式"}
        >
          <span
            className={`transition-transform duration-500 ${light ? "rotate-180" : "rotate-0"}`}
          >
            {light ? (
              <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.7">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.7">
                <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5 8.5 8.5 0 1 0 20.5 14.5Z" />
              </svg>
            )}
          </span>
        </button>
      </nav>

      <div className="pointer-events-none absolute left-1/2 hidden -translate-x-1/2 items-center gap-2 lg:flex">
        <span className="text-[13px] font-semibold tracking-[0.18em] text-white/55">
          FNCinema
        </span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <button
          onClick={() => onNavigate({ name: "search" })}
          className="flex h-8 w-[168px] items-center gap-2 rounded-full bg-white/[0.07] px-3 text-[12px] font-medium text-white/45 ring-1 ring-inset ring-white/[0.05] backdrop-blur transition hover:bg-white/[0.12] hover:text-white/75 xl:w-[220px]"
        >
          <SearchIcon className="h-3.5 w-3.5" />
          <span>搜索</span>
          <span className="ml-auto rounded bg-white/10 px-1.5 py-0.5 text-[9px] text-white/30">
            Ctrl K
          </span>
        </button>

        <div className="relative">
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="flex h-8 items-center gap-2 rounded-full px-1.5 transition hover:bg-white/10"
            aria-label="账号"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.12] text-[10px] font-semibold text-white/75">
              {(account || "U").slice(0, 1).toUpperCase()}
            </span>
            <span className="hidden max-w-[80px] truncate text-[11.5px] text-white/55 xl:block">
              {account || "已登录"}
            </span>
          </button>
          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setMenuOpen(false)}
              />
              <div className="absolute right-0 top-10 z-50 w-44 overflow-hidden rounded-xl border border-white/10 bg-[#17171c]/95 p-1 shadow-2xl shadow-black/60 backdrop-blur">
                <div className="px-3 py-2 text-[11px] text-white/35">
                  {account || "已登录"}
                </div>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onNavigate({ name: "settings" });
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-white/70 transition hover:bg-white/[0.08] hover:text-white"
                >
                  设置
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onLogout();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-white/55 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <LogoutIcon className="h-4 w-4" />
                  退出登录
                </button>
              </div>
            </>
          )}
        </div>

        <div className="ml-1 flex items-center gap-0.5">
          <button
            onClick={api.minimizeWindow}
            className="flex h-8 w-9 items-center justify-center rounded text-[15px] leading-none text-white/50 transition hover:bg-white/10 hover:text-white"
            aria-label="最小化"
          >
            −
          </button>
          <button
            onClick={api.maximizeWindow}
            className="flex h-8 w-9 items-center justify-center rounded text-[13px] text-white/50 transition hover:bg-white/10 hover:text-white"
            aria-label="最大化"
          >
            □
          </button>
          <button
            onClick={api.closeWindow}
            className="flex h-8 w-9 items-center justify-center rounded text-[16px] leading-none text-white/50 transition hover:bg-red-500/80 hover:text-white"
            aria-label="关闭"
          >
            ×
          </button>
        </div>
      </div>
    </div>
  );
}

function TopNav({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition ${
        active
          ? "bg-white/[0.12] font-semibold text-white"
          : "text-white/60 hover:bg-white/[0.07] hover:text-white/90"
      }`}
      title={label}
    >
      <span className={active ? "text-sky-300" : "text-white/35"}>{icon}</span>
      <span className="hidden md:block">{label}</span>
    </button>
  );
}
