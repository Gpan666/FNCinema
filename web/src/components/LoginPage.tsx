import { useEffect, useState } from "react";
import { api } from "../lib/ipc";

interface Props {
  onSuccess: () => void;
}

interface HistoryItem {
  domain: string;
  account: string;
  accessCode?: string;
}

export default function LoginPage({ onSuccess }: Props) {
  const [baseUrl, setBaseUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    api
      .getSavedConfig()
      .then((cfg) => setHistory(cfg.history ?? []))
      .catch(() => setHistory([]));

    // WebView2 会自动填充上次提交的表单（把服务器地址等填进去），
    // 这里挂载后清空，避免出现"内置地址"的错觉。
    const timer = setTimeout(() => {
      document.querySelectorAll<HTMLInputElement>("form input").forEach((el) => {
        if (el.value) {
          el.value = "";
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
    }, 60);
    return () => clearTimeout(timer);
  }, []);

  const isFnId =
    baseUrl.trim().length >= 6 &&
    baseUrl.trim().length <= 30 &&
    !baseUrl.includes(".") &&
    !baseUrl.includes("http");

  function pickHistory(item: HistoryItem) {
    setBaseUrl(item.domain);
    setUsername(item.account);
    if (item.accessCode) setAccessCode(item.accessCode);
    setShowHistory(false);
    setError("");
  }

  /** 规范化服务器地址：补协议与飞牛影视默认端口 */
  function normalizeUrl(raw: string): string {
    let url = raw.trim();
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      url = `http://${url}`;
    }
    try {
      const parsed = new URL(url);
      if (!parsed.port) parsed.port = "5666";
      return parsed.origin;
    } catch {
      return url;
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const timeout = setTimeout(() => {
      setBusy(false);
      setError("登录超时，请检查服务器地址与网络");
    }, 20000);
    try {
      if (isFnId) {
        // FN Connect OAuth：打开系统浏览器让用户授权，再回来粘授权码
        const oauthUrl = await api.fnIdLoginUrl(baseUrl.trim());
        window.open(oauthUrl, "_blank");
        setError("已在浏览器打开 FN Connect，请在下方粘贴授权码完成登录");
        return;
      }
      const url = normalizeUrl(baseUrl);
      await api.login(url, username, password, accessCode.trim());
      // 记录登录历史，便于下次直接选择
      api.addHistoryItem(url, username, accessCode.trim()).catch(() => undefined);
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
      const oauthBase = `https://5ddd.com/${baseUrl.trim()}`;
      await api.fnIdExchangeCode(accessCode.trim(), oauthBase);
      onSuccess();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-[url('/login/bg-login.webp')] bg-cover bg-center">
      <form
        onSubmit={submit}
        className="w-[380px] space-y-4 rounded-xl border border-white/20 bg-[rgba(37,43,55,0.5)] p-7 shadow-2xl backdrop-blur-xl"
      >
        <div className="flex flex-col items-center gap-2 pb-1">
          <img src="/login/logo.png" alt="飞牛影视" className="w-[110px]" />
          <span className="text-xs italic text-white/60">FNCinema 客户端</span>
        </div>

        <label className="block space-y-1">
          <span className="text-xs text-white/80">
            {isFnId ? "FN ID（远程访问）" : "服务器地址"}
          </span>
          <div className="relative">
            <input
              value={baseUrl}
              autoComplete="off"
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={isFnId ? "请输入 FN ID" : "域名或 IP:端口"}
              className="w-full rounded-lg border border-white/20 bg-[rgba(47,53,66,0.4)] px-3 py-2 text-sm text-white outline-none placeholder:text-white/40 focus:border-sky-400"
            />
            {history.length > 0 && (
              <>
                <button
                  type="button"
                  title="登录历史"
                  onClick={() => setShowHistory((v) => !v)}
                  className="absolute right-2 top-1/2 h-5 w-5 -translate-y-1/2 opacity-70 hover:opacity-100"
                >
                  <img src="/login/history.png" alt="历史" className="h-5 w-5" />
                </button>
                {showHistory && (
                  <div className="absolute left-0 right-0 top-full z-10 mt-1 max-h-40 overflow-auto rounded-lg border border-white/20 bg-[rgba(30,34,44,0.95)] py-1 text-sm shadow-xl">
                    {history.map((item) => (
                      <button
                        type="button"
                        key={`${item.domain}-${item.account}`}
                        onClick={() => pickHistory(item)}
                        className="block w-full truncate px-3 py-1.5 text-left text-white/85 hover:bg-white/10"
                      >
                        {item.account} @ {item.domain}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </label>

        {!isFnId && (
          <>
            <label className="block space-y-1">
              <span className="text-xs text-white/80">用户名</span>
              <input
                value={username}
                autoComplete="off"
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-lg border border-white/20 bg-[rgba(47,53,66,0.4)] px-3 py-2 text-sm text-white outline-none focus:border-sky-400"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-white/80">密码</span>
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-white/20 bg-[rgba(47,53,66,0.4)] px-3 py-2 text-sm text-white outline-none focus:border-sky-400"
              />
            </label>
          </>
        )}

        <label className="block space-y-1">
          <span className="text-xs text-white/80">
            {isFnId ? "OAuth 授权码" : "访问码（可选）"}
          </span>
          <input
            value={accessCode}
            autoComplete="off"
            onChange={(e) => setAccessCode(e.target.value)}
            className="w-full rounded-lg border border-white/20 bg-[rgba(47,53,66,0.4)] px-3 py-2 text-sm text-white outline-none focus:border-sky-400"
          />
        </label>

        {error && <p className="text-sm text-amber-300">{error}</p>}

        <div className="flex gap-2 pt-1">
          <button
            type="submit"
            disabled={busy}
            className="flex-1 rounded-lg bg-sky-600 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {busy ? "处理中…" : isFnId ? "打开授权页" : "登录"}
          </button>
          {isFnId && accessCode.trim() && (
            <button
              type="button"
              onClick={exchangeFnCode}
              disabled={busy}
              className="flex-1 rounded-lg bg-emerald-600 py-2 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              用授权码登录
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
