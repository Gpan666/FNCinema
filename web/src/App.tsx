import { useEffect, useState } from "react";
import Titlebar from "./components/Titlebar";
import LoginPage from "./components/LoginPage";
import Shell from "./components/Shell";
import HomePage from "./components/HomePage";
import LibraryPage from "./components/LibraryPage";
import DetailPage from "./components/DetailPage";
import SearchPage from "./components/SearchPage";
import FavoritesPage from "./components/FavoritesPage";
import SettingsPage from "./components/SettingsPage";
import { api } from "./lib/ipc";
import type { Route } from "./lib/routes";

export default function App() {
  const [checking, setChecking] = useState(true);
  const [loggedIn, setLoggedIn] = useState(false);
  const [error, setError] = useState("");
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);

  useEffect(() => {
    let cancelled = false;
    api
      .autoLogin()
      .then((ok) => {
        if (cancelled) return;
        setLoggedIn(ok);
        setChecking(false);
      })
      .catch(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function onSuccess() {
    setStack([{ name: "home" }]);
    setLoggedIn(true);
  }

  function navigate(route: Route) {
    setStack((current) => {
      if (route.name === "detail") return [...current, route];
      return [route];
    });
  }

  function back() {
    setStack((current) => (current.length > 1 ? current.slice(0, -1) : current));
  }

  async function logout() {
    try {
      // logout 会让 Rust 侧清空会话并重载本地页面，回到登录页
      await api.logout();
    } catch (e) {
      setError(String(e));
    }
  }

  const route = stack[stack.length - 1];

  return (
    <div className="flex h-full flex-col text-[var(--text-primary,#e5e5e5)]">
      {!loggedIn && <Titlebar />}
      {loggedIn ? (
        <main className="relative min-h-0 flex-1 overflow-hidden">
          <Shell
            route={route}
            onNavigate={navigate}
            onBack={back}
            canBack={stack.length > 1}
            onLogout={logout}
          >
            {route.name === "home" && <HomePage onNavigate={navigate} />}
            {route.name === "library" && (
              <LibraryPage
                ancestorGuid={route.guid}
                title={route.title}
                onNavigate={navigate}
              />
            )}
            {route.name === "detail" && (
              <DetailPage
                guid={route.guid}
                onNavigate={navigate}
                initialDialog={route.dialog}
              />
            )}
            {route.name === "search" && <SearchPage onNavigate={navigate} />}
            {route.name === "favorites" && <FavoritesPage onNavigate={navigate} />}
            {route.name === "settings" && (
              <SettingsPage tab={route.tab} onNavigate={navigate} />
            )}
          </Shell>
        </main>
      ) : (
        <main className="relative flex-1 overflow-hidden">
          {checking ? (
            <div className="flex h-full items-center justify-center text-sm opacity-60">
              正在恢复会话…
            </div>
          ) : (
            <>
              {error && (
                <p className="mx-auto mt-4 max-w-lg rounded-lg bg-red-500/10 px-4 py-2 text-center text-sm text-red-300">
                  {error}
                </p>
              )}
              <LoginPage onSuccess={onSuccess} />
            </>
          )}
        </main>
      )}
    </div>
  );
}
