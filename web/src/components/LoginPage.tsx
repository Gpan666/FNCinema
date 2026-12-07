import { useState } from "react";
import { api } from "../lib/ipc";

interface Props {
  onSuccess: () => void;
}

export default function LoginPage({ onSuccess }: Props) {
  const [baseUrl, setBaseUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const url = baseUrl.startsWith("http") ? baseUrl : `http://${baseUrl}`;
      await api.login(url, username, password);
      localStorage.setItem("fntv_base_url", url);
      onSuccess();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center">
      <form
        onSubmit={submit}
        className="w-[380px] space-y-5 rounded-xl border border-white/10 bg-black/30 p-8 backdrop-blur-xl"
      >
        <h1 className="text-center text-2xl font-medium">登录飞牛影视</h1>

        <label className="block space-y-1">
          <span className="text-xs opacity-70">服务器地址</span>
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="192.168.1.10:8000"
            className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 outline-none focus:border-sky-500"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs opacity-70">用户名</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 outline-none focus:border-sky-500"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs opacity-70">密码</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 outline-none focus:border-sky-500"
          />
        </label>

        {error && <p className="text-sm text-red-400">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-sky-600 py-2 font-medium hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? "登录中…" : "登录"}
        </button>
      </form>
    </div>
  );
}
