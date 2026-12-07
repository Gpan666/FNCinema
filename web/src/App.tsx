import { useEffect, useState } from "react";
import Titlebar from "./components/Titlebar";
import LoginPage from "./components/LoginPage";
import { api } from "./lib/ipc";

export default function App() {
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .autoLogin()
      .then(async (ok) => {
        if (cancelled) return;
        if (!ok) {
          setChecking(false);
          return;
        }
        try {
          await api.openWebUI();
        } catch (e) {
          if (!cancelled) setError(String(e));
        }
        // main 窗口始终保留可用的登录表单，作为 Web UI 加载失败时的兜底
        if (!cancelled) setChecking(false);
      })
      .catch(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSuccess() {
    try {
      await api.openWebUI();
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="flex h-full flex-col text-[var(--text-primary,#e5e5e5)]">
      <Titlebar />
      <main className="flex-1 overflow-hidden">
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
    </div>
  );
}
