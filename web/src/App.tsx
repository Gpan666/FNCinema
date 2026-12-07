import { useEffect, useState } from "react";
import Titlebar from "./components/Titlebar";
import LoginPage from "./components/LoginPage";
import LibraryPage from "./components/LibraryPage";
import { api } from "./lib/ipc";

export default function App() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    api
      .autoLogin()
      .then((ok) => setLoggedIn(ok))
      .catch(() => setLoggedIn(false))
      .finally(() => setChecking(false));
  }, []);

  return (
    <div className="flex h-full flex-col text-[var(--text-primary,#e5e5e5)]">
      <Titlebar />
      <main className="flex-1 overflow-hidden">
        {checking ? (
          <div className="flex h-full items-center justify-center text-sm opacity-60">
            正在恢复会话…
          </div>
        ) : loggedIn ? (
          <LibraryPage />
        ) : (
          <LoginPage onSuccess={() => setLoggedIn(true)} />
        )}
      </main>
    </div>
  );
}
