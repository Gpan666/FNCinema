import { useState } from "react";
import { api } from "../lib/ipc";

interface Props {
  onSuccess: () => void;
}

export default function LoginPage({ onSuccess }: Props) {
  const [baseUrl, setBaseUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isFnId =
    baseUrl.trim().length >= 6 &&
    baseUrl.trim().length <= 30 &&
    !baseUrl.includes(".") &&
    !baseUrl.includes("http");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    // 防止后端异常时按钮永久卡在"处理中"
    const timeout = setTimeout(() => {
      setBusy(false);
      setError("登录超时，请检查服务器地址和端口（默认 5666）");
    }, 20000);
    try {
      if (isFnId) {
        // FN Connect OAuth：打开系统浏览器让用户授权，再回来粘授权码
        const oauthUrl = await api.fnIdLoginUrl(baseUrl.trim());
        window.open(oauthUrl, "_blank");
        setError("已在浏览器打开 FN Connect，请在下方粘贴授权码完成登录");
        return;
      }
      let url = baseUrl.trim();
      if (!url.startsWith("http")) url = `http://${url}`;
      // 未指定端口时默认飞牛影视 5666
      try {
        const parsed = new URL(url);
        if (!parsed.port) {
          parsed.port = "5666";
          url = parsed.origin;
        }
      } catch {
        /* 交给后端报错 */
      }
      await api.login(url, username, password, accessCode.trim());
      onSuccess();
    } catch (err) {
      setError(String(err));
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }

  async function exchangeFnCode() {
    setError("");
    setBusy(true);
    try {
      const base = baseUrl.trim();
      const oauthBase = `https://5ddd.com/${base}`;
      await api.fnIdExchangeCode(accessCode.trim(), oauthBase);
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
        className="w-[400px] space-y-5 rounded-xl border border-white/10 bg-black/30 p-8 backdrop-blur-xl"
      >
        <h1 className="text-center text-2xl font-medium">登录飞牛影视</h1>

        <label className="block space-y-1">
          <span className="text-xs opacity-70">
            {isFnId ? "FN ID（远程访问）" : "服务器地址"}
          </span>
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="192.168.5.219:5666 或 FN ID"
            className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 outline-none focus:border-sky-500"
          />
        </label>

        {!isFnId && (
          <>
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
          </>
        )}

        <label className="block space-y-1">
          <span className="text-xs opacity-70">
            {isFnId ? "OAuth 授权码" : "访问码（可选）"}
          </span>
          <input
            value={accessCode}
            onChange={(e) => setAccessCode(e.target.value)}
            className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 outline-none focus:border-sky-500"
          />
        </label>

        {error && <p className="text-sm text-amber-400">{error}</p>}

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={busy}
            className="flex-1 rounded-lg bg-sky-600 py-2 font-medium hover:bg-sky-500 disabled:opacity-50"
          >
            {busy ? "处理中…" : isFnId ? "打开授权页" : "登录"}
          </button>
          {isFnId && accessCode.trim() && (
            <button
              type="button"
              onClick={exchangeFnCode}
              disabled={busy}
              className="flex-1 rounded-lg bg-emerald-600 py-2 font-medium hover:bg-emerald-500 disabled:opacity-50"
            >
              用授权码登录
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
