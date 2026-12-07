import { useState } from "react";
import Titlebar from "./components/Titlebar";
import LoginPage from "./components/LoginPage";
import LibraryPage from "./components/LibraryPage";

export default function App() {
  const [loggedIn, setLoggedIn] = useState(
    () => !!localStorage.getItem("fntv_base_url"),
  );

  return (
    <div className="flex h-full flex-col text-[var(--text-primary,#e5e5e5)]">
      <Titlebar />
      <main className="flex-1 overflow-hidden">
        {loggedIn ? <LibraryPage /> : <LoginPage onSuccess={() => setLoggedIn(true)} />}
      </main>
    </div>
  );
}
