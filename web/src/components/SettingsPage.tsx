import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  api,
  type MdbCreateInput,
  type MdbLibrary,
  type ScheduleTask,
  type ServerInfo,
  type ServerUser,
} from "../lib/ipc";
import { setAppearance, useAppearance, type ThemeMode } from "../lib/appearance";
import type { Route } from "../lib/routes";
import { firstImage } from "../lib/media";
import { useImage } from "../lib/useImage";
import { EmptyState } from "./cards";

type Tab =
  | "password"
  | "playback"
  | "appearance"
  | "libraries"
  | "users"
  | "server"
  | "tasks"
  | "tmdb";

const GROUPS: Array<{ title: string; items: Array<{ id: Tab; label: string }> }> = [
  {
    title: "账号",
    items: [
      { id: "password", label: "修改密码" },
      { id: "playback", label: "播放偏好" },
      { id: "appearance", label: "外观" },
    ],
  },
  {
    title: "影视服务器",
    items: [
      { id: "libraries", label: "媒体库" },
      { id: "users", label: "用户" },
      { id: "server", label: "设置" },
      { id: "tasks", label: "任务计划" },
    ],
  },
  {
    title: "图片来源",
    items: [{ id: "tmdb", label: "TMDB 高清图" }],
  },
];

const TAB_IDS = new Set<string>(GROUPS.flatMap((group) => group.items.map((item) => item.id)));

interface Props {
  tab?: string;
  onNavigate: (route: Route) => void;
}

export default function SettingsPage({ tab, onNavigate }: Props) {
  const [current, setCurrent] = useState<Tab>(
    tab && TAB_IDS.has(tab) ? (tab as Tab) : "password",
  );
  const [toast, setToast] = useState("");

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <div className="flex min-h-full gap-10 px-10 pb-16 pt-[80px]">
      <aside className="w-[164px] shrink-0">
        <h1 className="mb-6 text-[24px] font-bold tracking-tight text-white/95">设置</h1>
        {GROUPS.map((group) => (
          <div key={group.title} className="mb-6">
            <div className="mb-2 px-2.5 text-[10px] font-medium uppercase tracking-[0.16em] text-white/25">
              {group.title}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setCurrent(item.id)}
                  className={`flex w-full items-center rounded-lg px-2.5 py-2 text-left text-[12.5px] transition ${
                    current === item.id
                      ? "bg-white/[0.09] font-medium text-white"
                      : "text-white/45 hover:bg-white/[0.05] hover:text-white/80"
                  }`}
                >
                  {item.label}
                  {current === item.id && (
                    <span className="ml-auto h-1.5 w-1.5 rounded-full bg-sky-400" />
                  )}
                </button>
              ))}
            </div>
          </div>
        ))}
      </aside>

      <div className="min-w-0 max-w-[1020px] flex-1">
        {current === "password" && <PasswordPanel notify={setToast} />}
        {current === "playback" && <PlaybackPanel notify={setToast} />}
        {current === "appearance" && <AppearancePanel />}
        {current === "libraries" && <LibrariesPanel notify={setToast} onNavigate={onNavigate} />}
        {current === "users" && <UsersPanel />}
        {current === "server" && <ServerPanel notify={setToast} />}
        {current === "tasks" && <TasksPanel />}
        {current === "tmdb" && <TmdbPanel notify={setToast} />}
      </div>

      {toast && (
        <div className="fixed right-6 top-16 z-50 rounded-xl bg-sky-500/15 px-4 py-2.5 text-[12px] text-sky-100 ring-1 ring-inset ring-sky-400/25 backdrop-blur">
          {toast}
        </div>
      )}
    </div>
  );
}

/* ---------- 通用 ---------- */

function PanelHeader({ title, desc, extra }: { title: string; desc?: string; extra?: ReactNode }) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4">
      <div>
        <h2 className="text-[19px] font-semibold text-white/95">{title}</h2>
        {desc && <p className="mt-1 text-[12px] text-white/35">{desc}</p>}
      </div>
      {extra}
    </div>
  );
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-white/[0.06] bg-white/[0.025] ${className}`}>
      {children}
    </div>
  );
}

function Button({
  children,
  onClick,
  disabled,
  variant = "ghost",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "ghost" | "danger";
}) {
  const styles =
    variant === "primary"
      ? "bg-white text-black hover:bg-white/90"
      : variant === "danger"
        ? "bg-red-500/15 text-red-200 ring-1 ring-inset ring-red-400/25 hover:bg-red-500/25"
        : "bg-white/[0.06] text-white/70 ring-1 ring-inset ring-white/[0.06] hover:bg-white/[0.12] hover:text-white";
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`rounded-full px-3.5 py-1.5 text-[11.5px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${styles}`}
    >
      {children}
    </button>
  );
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start gap-4 border-b border-white/[0.05] px-5 py-3.5 last:border-b-0">
      <span className="w-[128px] shrink-0 text-[12px] text-white/35">{label}</span>
      <span className="min-w-0 break-all text-[12.5px] text-white/75">{value}</span>
    </div>
  );
}

function ToggleLine({
  title,
  desc,
  enabled,
  onChange,
}: {
  title: string;
  desc: string;
  enabled: boolean;
  onChange?: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-4 border-b border-white/[0.05] px-5 py-4 last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px] font-medium text-white/80">{title}</div>
        <div className="mt-0.5 text-[11px] leading-5 text-white/35">{desc}</div>
      </div>
      {onChange ? (
        <button
          onClick={() => onChange(!enabled)}
          className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition ${
            enabled ? "bg-sky-500" : "bg-white/15"
          }`}
          aria-label={title}
        >
          <span
            className={`absolute top-[3px] h-4 w-4 rounded-full bg-white transition ${
              enabled ? "left-[19px]" : "left-[3px]"
            }`}
          />
        </button>
      ) : (
        <span className="shrink-0 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[10.5px] text-emerald-200/80">
          {enabled ? "已开启" : "已关闭"}
        </span>
      )}
    </div>
  );
}

function pace(value: number, total: number) {
  if (!total) return 0;
  return Math.max(0, Math.min(100, Math.round((value / total) * 100)));
}

function fmtTime(ts?: number) {
  if (!ts) return "—";
  const ms = ts < 1_000_000_000_000 ? ts * 1000 : ts;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ---------- 账号 ---------- */

function PasswordPanel({ notify }: { notify: (msg: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .getUserInfo()
      .then((info) => setUsername((info.username as string) ?? ""))
      .catch(() => {});
  }, []);

  const tooShort = password.length > 0 && password.length < 6;
  const mismatch = confirm.length > 0 && password !== confirm;
  const canSave = password.length >= 6 && password === confirm && !saving;

  async function submit() {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      await api.changePassword(password);
      setPassword("");
      setConfirm("");
      notify("密码已更新");
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PanelHeader title="修改密码" desc="更新当前飞牛影视账号的登录密码" />
      <Card className="max-w-[560px]">
        <div className="flex items-center gap-3 border-b border-white/[0.05] px-5 py-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.08] text-[15px] font-semibold text-white/70">
            {(username || "U").slice(0, 1).toUpperCase()}
          </span>
          <div>
            <div className="text-[13px] font-medium text-white/85">{username || "当前账号"}</div>
            <div className="text-[11px] text-white/35">密码修改后会自动保持登录</div>
          </div>
        </div>
        <div className="space-y-4 px-5 py-5">
          <label className="block">
            <span className="mb-1.5 block text-[12px] text-white/45">新密码</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 6 位字符"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[13px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/25 focus:ring-sky-400/50"
            />
            {tooShort && <span className="mt-1 block text-[11px] text-amber-300/80">密码至少需要 6 位</span>}
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[12px] text-white/45">确认新密码</span>
            <input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
              placeholder="再次输入新密码"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[13px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/25 focus:ring-sky-400/50"
            />
            {mismatch && <span className="mt-1 block text-[11px] text-amber-300/80">两次输入的密码不一致</span>}
          </label>
          {error && (
            <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[11.5px] text-red-300">{error}</div>
          )}
          <div className="flex items-center gap-3 pt-1">
            <button
              onClick={submit}
              disabled={!canSave}
              className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? "保存中…" : "保存新密码"}
            </button>
            <span className="text-[11px] text-white/25">修改后其他设备需要重新登录</span>
          </div>
        </div>
      </Card>
    </div>
  );
}

function PlaybackPanel({ notify }: { notify: (msg: string) => void }) {
  const [mode, setMode] = useState("direct");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api
      .getExitMode()
      .then((value) => {
        setMode(value || "direct");
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  async function changeMode(value: string) {
    const previous = mode;
    setMode(value);
    try {
      await api.setExitMode(value);
      notify("播放偏好已保存");
    } catch (e) {
      setMode(previous);
      notify(String(e));
    }
  }

  return (
    <div>
      <PanelHeader title="播放偏好" desc="本地客户端的播放与退出行为" />
      <Card className="mb-5">
        <div className="px-5 pb-1 pt-4 text-[12px] font-medium text-white/70">关闭窗口时</div>
        <div className="grid gap-2 px-5 pb-5 pt-2 sm:grid-cols-2">
          {[
            { id: "direct", title: "直接退出", desc: "关闭窗口即退出客户端，停止播放" },
            { id: "minimize", title: "最小化到托盘", desc: "隐藏到系统托盘，后台继续运行" },
          ].map((option) => (
            <button
              key={option.id}
              onClick={() => loaded && changeMode(option.id)}
              className={`rounded-xl px-4 py-3 text-left ring-1 ring-inset transition ${
                mode === option.id
                  ? "bg-sky-500/10 ring-sky-400/40"
                  : "bg-white/[0.03] ring-white/[0.06] hover:bg-white/[0.06]"
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    mode === option.id ? "bg-sky-400" : "bg-white/20"
                  }`}
                />
                <span className="text-[12.5px] font-medium text-white/80">{option.title}</span>
              </div>
              <div className="mt-1 pl-4 text-[11px] text-white/35">{option.desc}</div>
            </button>
          ))}
        </div>
      </Card>
      <Card>
        <ToggleLine title="记忆播放进度" desc="退出后保留观看位置，下次从上次进度继续播放" enabled />
        <ToggleLine title="智能跳过片头" desc="自动识别并跳过剧集片头，可在剧集详情中调整" enabled />
        <ToggleLine title="自动加载外挂字幕" desc="播放时自动匹配并加载服务器上的字幕文件" enabled />
        <ToggleLine title="播放结束后回传进度" desc="观看完成时同步进度到服务器" enabled />
      </Card>
      <p className="mt-3 text-[11px] leading-5 text-white/25">
        以上播放能力由内置 MPV 播放器提供，默认全部开启。
      </p>
    </div>
  );
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

function ThemePreview({ mode }: { mode: ThemeMode }) {
  if (mode === "system") {
    return (
      <div className="keep-colors flex h-[112px] overflow-hidden rounded-t-xl">
        <div className="flex w-1/2 items-center justify-center bg-[#eef1f6]">
          <span className="block h-14 w-9 rounded-md bg-[#dfe4ee]" />
        </div>
        <div className="flex w-1/2 items-center justify-center bg-[#191c24]">
          <span className="block h-14 w-9 rounded-md bg-[#2a2f3a]" />
        </div>
      </div>
    );
  }
  const light = mode === "light";
  return (
    <div
      className={`keep-colors flex h-[112px] items-center justify-center rounded-t-xl ${
        light ? "bg-[#eef1f6]" : "bg-[#191c24]"
      }`}
    >
      <span
        className={`block h-14 w-9 rounded-md ${
          light ? "bg-[#dfe4ee]" : "bg-[#2a2f3a]"
        }`}
      />
    </div>
  );
}

function CardStyleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between py-3.5">
      <span className="text-[12.5px] font-medium text-white/80">{label}</span>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  );
}

function AppearancePanel() {
  const appearance = useAppearance();

  return (
    <div>
      <h2 className="text-[19px] font-semibold text-white/95">账号 - 外观</h2>

      <section className="mt-7">
        <h3 className="text-[13.5px] font-semibold text-white/80">主题模式</h3>
        <div className="mt-4 grid max-w-[680px] grid-cols-3 gap-4">
          {THEME_OPTIONS.map((option) => {
            const active = appearance.theme === option.value;
            return (
              <button
                key={option.value}
                onClick={() => setAppearance({ theme: option.value })}
                className={`overflow-hidden rounded-xl border text-left transition ${
                  active
                    ? "border-sky-400 shadow-[0_0_0_1px_rgba(56,189,248,0.6)]"
                    : "border-white/[0.1] hover:border-white/25"
                }`}
              >
                <ThemePreview mode={option.value} />
                <div className="flex items-center gap-2 border-t border-white/[0.08] bg-white/[0.03] px-4 py-3">
                  <span
                    className={`flex h-[14px] w-[14px] items-center justify-center rounded-full border ${
                      active ? "border-sky-400" : "border-white/35"
                    }`}
                  >
                    {active && <span className="h-[6px] w-[6px] rounded-full bg-sky-400" />}
                  </span>
                  <span className="text-[12px] font-medium text-white/80">{option.label}</span>
                </div>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[11px] leading-5 text-white/30">
          浅色模式仅应用于首页以外的界面，首页始终保持沉浸式深色。
        </p>
      </section>

      <section className="mt-9">
        <h3 className="text-[13.5px] font-semibold text-white/80">卡片样式</h3>
        <div className="mt-4 max-w-[680px] rounded-2xl border border-white/[0.08] bg-white/[0.02] p-7">
          <div className="flex justify-center">
            <div className="keep-colors relative h-[276px] w-[184px] overflow-hidden rounded-xl bg-gradient-to-b from-[#4b7fa8] via-[#42566b] to-[#232a33] shadow-2xl shadow-black/40">
              {appearance.rating && (
                <span className="absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                  ★ 8.6
                </span>
              )}
              <div className="absolute inset-x-0 top-9 text-center text-[26px] font-light tracking-[0.28em] text-white/90">
                TRIM
              </div>
              <div className="absolute inset-x-0 top-[72px] text-center text-[7px] tracking-[0.16em] text-white/55">
                Taking you toward the unknown
              </div>
              <div className="absolute inset-x-0 bottom-9 px-4 text-center text-[6px] leading-3 text-white/45">
                ( 2 ) · 韩国 · 剧情 · 悬疑
              </div>
              {appearance.watched && (
                <span className="absolute bottom-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[8px] text-white/85">
                  已看
                </span>
              )}
              {appearance.resolution && (
                <div className="absolute bottom-2 right-2 flex gap-1">
                  <span className="rounded bg-black/60 px-1.5 py-0.5 text-[8px] text-white/85">4K</span>
                  <span className="rounded bg-black/60 px-1.5 py-0.5 text-[8px] text-white/60">1080</span>
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 divide-y divide-white/[0.06] border-t border-white/[0.06]">
            <CardStyleRow
              label="评分"
              checked={appearance.rating}
              onChange={(value) => setAppearance({ rating: value })}
            />
            <CardStyleRow
              label="已观看"
              checked={appearance.watched}
              onChange={(value) => setAppearance({ watched: value })}
            />
            <CardStyleRow
              label="分辨率"
              checked={appearance.resolution}
              onChange={(value) => setAppearance({ resolution: value })}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

/* ---------- 媒体库管理 ---------- */

function LibrariesPanel({
  notify,
  onNavigate,
}: {
  notify: (msg: string) => void;
  onNavigate: (route: Route) => void;
}) {
  const [items, setItems] = useState<MdbLibrary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [scanningAll, setScanningAll] = useState(false);
  const [creating, setCreating] = useState(false);

  function load() {
    setLoading(true);
    setError("");
    api
      .mdbList()
      .then((list) => {
        setItems(list ?? []);
        setLoading(false);
      })
      .catch((e) => {
        setError(String(e));
        setLoading(false);
      });
  }

  useEffect(() => {
    load();
  }, []);

  async function scan(guid: string) {
    setBusy(guid);
    try {
      await api.mdbScan(guid);
      notify("已开始扫描该媒体库");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  async function scanAll() {
    setScanningAll(true);
    try {
      await api.mdbScanAll();
      notify("已开始扫描全部媒体库");
    } catch (e) {
      setError(String(e));
    } finally {
      setScanningAll(false);
    }
  }

  async function remove(lib: MdbLibrary) {
    if (
      !window.confirm(
        `确定删除媒体库「${lib.name}」？\n只会移除媒体库配置，不会删除磁盘上的文件。`,
      )
    ) {
      return;
    }
    setBusy(lib.guid);
    try {
      await api.mdbDelete(lib.guid);
      notify("媒体库已删除");
      load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  async function create(input: MdbCreateInput) {
    await api.mdbCreate(input);
    notify("创建媒体库成功");
    setCreating(false);
    load();
  }

  return (
    <div>
      <PanelHeader
        title="媒体库"
        desc="管理服务器上的媒体库目录与扫描"
        extra={
          <div className="flex items-center gap-2">
            <Button variant="primary" onClick={() => setCreating(true)}>
              新建媒体库
            </Button>
            <Button onClick={scanAll} disabled={scanningAll}>
              {scanningAll ? "提交中…" : "扫描全部"}
            </Button>
            <Button onClick={load} disabled={loading}>
              刷新
            </Button>
          </div>
        }
      />

      {error && (
        <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-2.5 text-[11.5px] text-red-300">{error}</div>
      )}

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-[74px] animate-pulse rounded-xl bg-white/[0.04]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="还没有媒体库"
          hint="点击右上角「新建媒体库」，填写服务器上的媒体目录即可创建。"
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-white/[0.06]">
          <div className="grid grid-cols-[52px_minmax(0,1.3fr)_minmax(0,2fr)_110px_120px_190px] items-center gap-3 border-b border-white/[0.06] bg-white/[0.03] px-4 py-2.5 text-[10.5px] font-medium uppercase tracking-wider text-white/30">
            <span />
            <span>名称</span>
            <span>目录</span>
            <span>类型</span>
            <span>最近更新</span>
            <span className="text-right">操作</span>
          </div>
          {items.map((lib) => (
            <MdbRow
              key={lib.guid}
              lib={lib}
              busy={busy === lib.guid}
              onScan={() => scan(lib.guid)}
              onDelete={() => remove(lib)}
              onBrowse={() =>
                onNavigate({ name: "library", guid: lib.guid, title: lib.name })
              }
            />
          ))}
        </div>
      )}
      <p className="mt-3 text-[11px] leading-5 text-white/25">
        目录需填写服务器上的真实路径，例如 /vol1/1000/Media；每行一个。新建后点击「扫描」即可入库。
      </p>
      {creating && (
        <CreateLibraryModal onClose={() => setCreating(false)} onSubmit={create} />
      )}
    </div>
  );
}

type MdbCategory = MdbCreateInput["category"];

const CATEGORY_OPTIONS: Array<{
  value: MdbCategory;
  label: string;
  desc: string;
  color: string;
  icon: ReactNode;
}> = [
  {
    value: "Movie",
    label: "电影",
    desc: "各种类型电影",
    color: "from-emerald-400/25 to-emerald-500/10 text-emerald-300",
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
      </svg>
    ),
  },
  {
    value: "TV",
    label: "电视节目",
    desc: "电视剧、综艺等",
    color: "from-violet-400/25 to-violet-500/10 text-violet-300",
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
        <rect x="3" y="7" width="18" height="13" rx="2" />
        <path d="M8 3l4 4 4-4" />
      </svg>
    ),
  },
  {
    value: "Mix",
    label: "混合影片",
    desc: "电影和电视节目",
    color: "from-amber-400/25 to-amber-500/10 text-amber-300",
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
        <rect x="3" y="5" width="12" height="12" rx="2" />
        <path d="M9 9h12v10H9z" />
      </svg>
    ),
  },
  {
    value: "IPTV",
    label: "电视直播",
    desc: "M3U8流媒体播放",
    color: "from-pink-400/25 to-pink-500/10 text-pink-300",
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
        <circle cx="12" cy="12" r="3" />
        <path d="M5.6 5.6a9 9 0 000 12.8M18.4 18.4a9 9 0 000-12.8M8.5 8.5a5 5 0 000 7M15.5 15.5a5 5 0 000-7" />
      </svg>
    ),
  },
  {
    value: "Others",
    label: "其他视频",
    desc: "个人视频、课程等",
    color: "from-sky-400/25 to-sky-500/10 text-sky-300",
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M10 9.5l5 2.5-5 2.5z" />
      </svg>
    ),
  },
];

const LANGUAGE_LABEL: Record<string, string> = {
  "zh-CN": "中文简体",
  "zh-TW": "中文繁体",
  en: "英文",
  ja: "日文",
  ko: "韩文",
};

function Toggle({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => !disabled && onChange(!checked)}
      disabled={disabled}
      className={`keep-colors relative h-[22px] w-[38px] shrink-0 rounded-full transition ${
        checked ? "bg-sky-500" : "bg-white/15"
      } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <span
        className={`absolute top-[3px] h-4 w-4 rounded-full bg-white transition ${
          checked ? "left-[19px]" : "left-[3px]"
        }`}
      />
    </button>
  );
}

function FieldBlock({
  title,
  desc,
  extra,
  children,
}: {
  title: string;
  desc?: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-2xl bg-white/[0.03] p-4 ring-1 ring-inset ring-white/[0.04]">
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <span className="text-[13.5px] font-semibold text-white/75">{title}</span>
        {extra}
      </div>
      {desc && <p className="mb-2.5 text-[11.5px] leading-5 text-white/35">{desc}</p>}
      {children}
    </div>
  );
}

function AdvancedToggle({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-4">
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-white/75">{title}</div>
        <div className="mt-0.5 text-[11px] leading-5 text-white/35">{desc}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  );
}

function CreateLibraryModal({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (input: MdbCreateInput) => Promise<void>;
}) {
  const [category, setCategory] = useState<MdbCategory>("Movie");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [dirs, setDirs] = useState<string[]>([]);
  const [dirInput, setDirInput] = useState("");
  const [showDirInput, setShowDirInput] = useState(false);

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [preferNfo, setPreferNfo] = useState(true);
  const [skipEnabled, setSkipEnabled] = useState(true);
  const [skipSize, setSkipSize] = useState(3);
  const [metaLang, setMetaLang] = useState("any");
  const [includeAdult, setIncludeAdult] = useState(false);
  const [autoScrap, setAutoScrap] = useState(false);
  const [subtitleLang, setSubtitleLang] = useState("any");
  const [viewType, setViewType] = useState(0);
  const [languages, setLanguages] = useState<string[]>(["zh-CN", "en"]);

  const [importType, setImportType] = useState<"url" | "upload" | "paste">("url");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceContent, setSourceContent] = useState("");
  const [sourceFile, setSourceFile] = useState<{ name: string; content: string } | null>(null);
  const [nasPath, setNasPath] = useState("");
  const [showNasPath, setShowNasPath] = useState(false);
  const [refreshInterval, setRefreshInterval] = useState(3600);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isIptv = category === "IPTV";
  const isOthers = category === "Others";

  useEffect(() => {
    api
      .getSavedConfig()
      .then((config) => (config.domain ? api.getSysConfig(config.domain) : null))
      .then((config) => {
        if (config?.supported_languages?.length) setLanguages(config.supported_languages);
      })
      .catch(() => {});
  }, []);

  const nameError = !nameTouched
    ? ""
    : isIptv && !name.trim()
      ? "请输入直播源名称"
      : !name.trim()
        ? "请输入媒体库名称"
        : name.trim().length > 32
          ? "媒体库名称长度不超过 32 个字符"
          : "";
  const skipError =
    !isIptv && skipEnabled && (skipSize < 1 || skipSize > 1024)
      ? "请输入 1-1024 之间的数字"
      : "";
  const contentLines = sourceContent ? sourceContent.split("\n").length : 0;
  const contentError =
    importType === "paste" && contentLines > 50000
      ? "内容过多，最多支持 50000 行"
      : importType === "paste" && sourceContent.length > 2 * 1024 * 1024
        ? "内容过大，最多支持 2 MB"
        : "";
  const urlError =
    isIptv && importType === "url" && sourceUrl.trim() === "" ? "请填写直播源链接" : "";

  const disabled =
    busy ||
    !name.trim() ||
    name.trim().length > 32 ||
    !!skipError ||
    (isIptv
      ? importType === "url"
        ? !sourceUrl.trim() || !!urlError
        : importType === "paste"
          ? !sourceContent.trim() || !!contentError
          : !sourceFile && !nasPath.trim()
      : dirs.length === 0);

  function addDir() {
    const value = dirInput.trim().replace(/\/+$/, "");
    if (value && !dirs.includes(value)) setDirs([...dirs, value]);
    setDirInput("");
    setShowDirInput(false);
  }

  function pickSourceFile(file?: File) {
    if (!file) return;
    if (!/\.(txt|m3u|m3u8)$/i.test(file.name)) {
      setError("当前仅支持 txt, m3u, m3u8 格式");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("内容过大，最多支持 10 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSourceFile({ name: file.name, content: String(reader.result ?? "") });
      setError("");
    };
    reader.readAsText(file);
  }

  async function submit() {
    setNameTouched(true);
    if (!name.trim()) return;
    if (name.trim().length > 32) return;
    if (!isIptv && dirs.length === 0) return;
    if (skipError) return;

    setBusy(true);
    setError("");
    try {
      if (isIptv) {
        if (importType === "url" && !sourceUrl.trim()) return;
        if (importType === "paste" && !sourceContent.trim()) return;
        if (importType === "upload" && !sourceFile && !nasPath.trim()) return;
        await onSubmit({
          name: name.trim(),
          category,
          dirList: [],
          iptv:
            importType === "url"
              ? {
                  sourceType: "url",
                  sourceUrl: sourceUrl.trim(),
                  refreshInterval,
                }
              : importType === "paste"
                ? { sourceType: "text", content: sourceContent }
                : sourceFile
                  ? { sourceType: "text", content: sourceFile.content }
                  : { sourceType: "local_file", localFilePath: nasPath.trim() },
        });
      } else {
        await onSubmit({
          name: name.trim(),
          category,
          dirList: dirs,
          metaLang,
          includeAdult,
          preferLocalNfo: preferNfo,
          skipFileSizeEnabled: skipEnabled,
          skipFileSize: skipSize,
          autoScrapSubtitle: autoScrap,
          subtitleLang,
          viewType: isOthers ? viewType : undefined,
        });
      }
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  const inputClass =
    "h-10 w-full rounded-lg bg-white/[0.06] px-3 text-[13px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.08] transition placeholder:text-white/25 focus:ring-sky-400/50";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm"
      onClick={() => !busy && onClose()}
    >
      <div
        className="flex max-h-[calc(100vh-48px)] w-full max-w-[920px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1b1d23] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] px-5 py-4">
          <h3 className="text-[16px] font-semibold text-white/95">创建媒体库</h3>
          <button
            onClick={() => !busy && onClose()}
            aria-label="关闭"
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/40 transition hover:bg-white/[0.08] hover:text-white/80"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <FieldBlock title="内容类型">
            <div className="grid grid-cols-5 gap-2.5">
              {CATEGORY_OPTIONS.map((option) => {
                const active = category === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setCategory(option.value)}
                    className={`flex min-h-[104px] flex-col items-start justify-center gap-1.5 rounded-xl border px-3.5 py-3 text-left transition ${
                      active
                        ? "border-sky-400 bg-white/[0.06] shadow-[inset_0_0_0_1px_rgba(56,189,248,0.9)]"
                        : "border-white/[0.08] hover:bg-white/[0.03]"
                    }`}
                  >
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br ${option.color}`}
                    >
                      {option.icon}
                    </span>
                    <span className="text-[12.5px] font-medium text-white/85">{option.label}</span>
                    <span className="text-[10.5px] leading-4 text-white/35">{option.desc}</span>
                  </button>
                );
              })}
            </div>
            {isOthers && (
              <p className="mt-2.5 text-[11.5px] leading-5 text-white/35">
                “其他视频” 媒体库不会从互联网上匹配影片和媒体元数据。
              </p>
            )}
          </FieldBlock>

          <FieldBlock title={isIptv ? "直播源名称" : "媒体库名称"}>
            <div className="relative">
              <input
                value={name}
                maxLength={32}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => setNameTouched(true)}
                onFocus={() => setNameTouched(false)}
                placeholder={isIptv ? "例如：体育直播源" : "请输入媒体库名称"}
                className={`${inputClass} pr-16`}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-white/25">
                {name.length} / 32
              </span>
            </div>
            {nameError && (
              <p className="mt-1.5 text-[11px] text-red-300">{nameError}</p>
            )}
          </FieldBlock>

          {isIptv ? (
            <>
              <FieldBlock title="直播源类型">
                <div className="grid grid-cols-3 gap-2.5">
                  {[
                    { value: "url" as const, label: "URL 导入" },
                    { value: "upload" as const, label: "上传文件" },
                    { value: "paste" as const, label: "粘贴内容" },
                  ].map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setImportType(option.value)}
                      className={`flex h-[72px] flex-col items-center justify-center gap-1.5 rounded-xl border text-[12px] transition ${
                        importType === option.value
                          ? "border-sky-400 bg-white/[0.06] text-sky-200 shadow-[inset_0_0_0_1px_rgba(56,189,248,0.9)]"
                          : "border-white/[0.08] text-white/55 hover:bg-white/[0.03]"
                      }`}
                    >
                      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
                        {option.value === "url" && <path d="M10 13a5 5 0 007.5.5l2-2a5 5 0 00-7-7l-1 1M14 11a5 5 0 00-7.5-.5l-2 2a5 5 0 007 7l1-1" />}
                        {option.value === "upload" && <path d="M12 16V4m0 0L7 9m5-5l5 5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />}
                        {option.value === "paste" && <path d="M9 4h6M9 4a2 2 0 00-2 2v13a1 1 0 001 1h8a1 1 0 001-1V6a2 2 0 00-2-2M9 4v2h6V4M9 11h6M9 15h4" />}
                      </svg>
                      {option.label}
                    </button>
                  ))}
                </div>
              </FieldBlock>

              {importType === "url" && (
                <FieldBlock title="直播源链接" desc="推荐使用 m3u 格式">
                  <input
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="https://example.com/playlist.m3u"
                    className={inputClass}
                  />
                  {urlError && <p className="mt-1.5 text-[11px] text-red-300">{urlError}</p>}
                  <div className="mt-3">
                    <span className="mb-1.5 block text-[12px] text-white/50">刷新间隔</span>
                    <select
                      value={refreshInterval}
                      onChange={(e) => setRefreshInterval(Number(e.target.value))}
                      className={inputClass}
                    >
                      <option value={0}>不刷新</option>
                      <option value={3600}>每小时</option>
                      <option value={10800}>每 3 小时</option>
                      <option value={21600}>每 6 小时</option>
                      <option value={43200}>每 12 小时</option>
                    </select>
                    <p className="mt-1.5 text-[11px] leading-5 text-white/30">
                      用于后续自动刷新 M3U 频道列表。
                    </p>
                  </div>
                </FieldBlock>
              )}

              {importType === "upload" && (
                <FieldBlock title="直播源文件">
                  {sourceFile ? (
                    <div className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.05] px-3.5 py-3">
                      <span className="truncate text-[12.5px] text-white/70">{sourceFile.name}</span>
                      <button
                        type="button"
                        onClick={() => setSourceFile(null)}
                        className="shrink-0 text-[11px] text-white/40 hover:text-white/75"
                      >
                        清除直播源文件
                      </button>
                    </div>
                  ) : (
                    <div
                      onClick={() => fileRef.current?.click()}
                      onDragEnter={(e) => {
                        e.preventDefault();
                        setDragging(true);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragging(false);
                        pickSourceFile(e.dataTransfer.files?.[0]);
                      }}
                      className={`flex h-[176px] cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border border-dashed text-center transition ${
                        dragging
                          ? "border-white/30 bg-white/[0.07]"
                          : "border-white/[0.12] bg-white/[0.02] hover:border-sky-400/50"
                      }`}
                    >
                      <svg viewBox="0 0 24 24" className="h-7 w-7 text-white/45" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M12 16V4m0 0L7 9m5-5l5 5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />
                      </svg>
                      <p className="text-[12px] text-white/45">
                        {dragging ? "拖拽 txt/m3u 文件到此处即可上传" : "拖拽文件到此处，当前仅支持 txt/m3u 格式"}
                      </p>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-white/[0.07] px-3 py-1.5 text-[11px] text-white/65">
                          从本地上传
                        </span>
                        <span className="rounded-full bg-white/[0.07] px-3 py-1.5 text-[11px] text-white/65">
                          从 NAS 上传
                        </span>
                      </div>
                    </div>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".txt,.m3u,.m3u8"
                    className="hidden"
                    onChange={(e) => {
                      pickSourceFile(e.target.files?.[0]);
                      e.currentTarget.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNasPath((value) => !value)}
                    className="mt-2 text-[11px] text-white/40 hover:text-white/75"
                  >
                    从 NAS 选择文件路径
                  </button>
                  {showNasPath && (
                    <input
                      value={nasPath}
                      onChange={(e) => setNasPath(e.target.value)}
                      placeholder="/vol1/1000/直播源.m3u"
                      className={`${inputClass} mt-2`}
                    />
                  )}
                </FieldBlock>
              )}

              {importType === "paste" && (
                <FieldBlock title="粘贴直播源内容">
                  <textarea
                    value={sourceContent}
                    onChange={(e) => setSourceContent(e.target.value)}
                    rows={7}
                    placeholder={'#EXTINF:-1 tvg-name="2GB.au@SD" tvg-logo="logo.png" group-title="News",2GB Sydney\nhttp://...'}
                    className="w-full resize-y rounded-lg bg-white/[0.06] px-3 py-2.5 text-[13px] leading-6 text-white/85 outline-none ring-1 ring-inset ring-white/[0.08] transition placeholder:text-white/25 focus:ring-sky-400/50"
                  />
                  {contentError && <p className="mt-1.5 text-[11px] text-red-300">{contentError}</p>}
                </FieldBlock>
              )}
            </>
          ) : (
            <>
              <FieldBlock title="媒体文件夹">
                <p className="mb-2.5 text-[12px] leading-5 text-white/45">
                  请先前往 NAS 【系统设置 - 应用 - 影视】中设置允许影视应用访问的文件夹。
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {dirs.map((dir) => (
                    <span
                      key={dir}
                      className="flex max-w-full items-center gap-2 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] text-white/70"
                    >
                      <span className="truncate">{dir}</span>
                      <button
                        type="button"
                        onClick={() => setDirs(dirs.filter((item) => item !== dir))}
                        aria-label="移除"
                        className="shrink-0 text-white/35 hover:text-white/80"
                      >
                        <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    title="点击添加媒体文件夹"
                    onClick={() => setShowDirInput((value) => !value)}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.08] text-white/60 transition hover:bg-white/[0.14] hover:text-white"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>
                </div>
                {showDirInput && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <input
                      value={dirInput}
                      onChange={(e) => setDirInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addDir();
                        }
                      }}
                      placeholder="/vol1/1000/Media"
                      className={inputClass}
                      autoFocus
                    />
                    <Button onClick={addDir}>添加</Button>
                  </div>
                )}
                <p className="mt-2.5 text-[11px] leading-5 text-white/30">
                  目录需填写服务器上的真实路径，例如 /vol1/1000/Media。
                </p>
              </FieldBlock>

              <div className="overflow-hidden rounded-2xl bg-white/[0.03] ring-1 ring-inset ring-white/[0.04]">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((value) => !value)}
                  className="flex w-full items-center justify-between px-4 py-3.5 text-left"
                >
                  <span className="text-[13.5px] font-semibold text-white/75">高级设置</span>
                  <svg
                    viewBox="0 0 24 24"
                    className={`h-4 w-4 text-white/40 transition ${advancedOpen ? "rotate-90" : ""}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </button>
                {advancedOpen && (
                  <div className="divide-y divide-white/[0.06] px-4 pb-4">
                    <AdvancedToggle
                      title="优先读取本地 NFO 和图片"
                      desc="优先读取本地 NFO 文件中的信息和本地图片，仅从互联网上获取缺失的信息。"
                      checked={preferNfo}
                      onChange={setPreferNfo}
                    />
                    <div className="py-4">
                      <div className="text-[12.5px] font-medium text-white/75">文件过滤</div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-white/55">
                        <input
                          type="checkbox"
                          checked={skipEnabled}
                          onChange={(e) => setSkipEnabled(e.target.checked)}
                          className="h-4 w-4 accent-sky-500"
                        />
                        <span>排除小于</span>
                        <input
                          type="number"
                          min={1}
                          max={1024}
                          value={skipSize}
                          disabled={!skipEnabled}
                          onChange={(e) => setSkipSize(Number(e.target.value) || 0)}
                          className="h-8 w-[72px] rounded-md bg-white/[0.06] px-2 text-center text-[12px] text-white/80 outline-none ring-1 ring-inset ring-white/[0.08] disabled:opacity-40"
                        />
                        <span>MB 的视频文件</span>
                      </div>
                      {skipError && <p className="mt-1.5 text-[11px] text-red-300">{skipError}</p>}
                    </div>
                    {!isOthers && (
                      <div className="py-4">
                        <div className="text-[12.5px] font-medium text-white/75">媒体元数据下载语言</div>
                        <p className="mt-0.5 text-[11px] leading-5 text-white/35">
                          优先使用首选语言下载元数据，如影片信息、演员信息、海报等。
                        </p>
                        <select
                          value={metaLang}
                          onChange={(e) => setMetaLang(e.target.value)}
                          className={`${inputClass} mt-2`}
                        >
                          <option value="any">任意语言</option>
                          {languages.map((lang) => (
                            <option key={lang} value={lang}>
                              {LANGUAGE_LABEL[lang] ?? lang}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {!isOthers && (
                      <>
                        <AdvancedToggle
                          title="媒体元数据允许成人内容"
                          desc="从第三方公开数据库搜索、下载元数据时，允许成人内容。成人内容判断依据为 TMDB 的成人标签。"
                          checked={includeAdult}
                          onChange={setIncludeAdult}
                        />
                        <AdvancedToggle
                          title="自动下载字幕"
                          desc="对未内嵌字幕的媒体文件，自动从互联网上下载字幕。"
                          checked={autoScrap}
                          onChange={setAutoScrap}
                        />
                        {autoScrap && (
                          <div className="py-4">
                            <div className="text-[12.5px] font-medium text-white/75">字幕下载语言</div>
                            <select
                              value={subtitleLang}
                              onChange={(e) => setSubtitleLang(e.target.value)}
                              className={`${inputClass} mt-2`}
                            >
                              <option value="any">任意语言</option>
                              {languages.map((lang) => (
                                <option key={lang} value={lang}>
                                  {LANGUAGE_LABEL[lang] ?? lang}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              {isOthers && (
                <FieldBlock title="列表视图">
                  <div className="flex flex-wrap items-center gap-2">
                    {[
                      { value: 0, label: "保留文件夹层级" },
                      { value: 1, label: "全部视频平铺" },
                    ].map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setViewType(option.value)}
                        className={`h-[46px] min-w-[180px] rounded-lg border px-4 text-[12px] transition ${
                          viewType === option.value
                            ? "border-sky-400 bg-white/[0.06] text-sky-200"
                            : "border-white/[0.08] text-white/55 hover:bg-white/[0.03]"
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </FieldBlock>
              )}
            </>
          )}

          {error && (
            <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[11.5px] text-red-300">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.06] px-5 py-3.5">
          <button
            onClick={onClose}
            disabled={busy}
            className="min-w-[120px] rounded-full bg-white/[0.06] px-4 py-2 text-[12px] font-medium text-white/70 transition hover:bg-white/[0.12] hover:text-white disabled:opacity-40"
          >
            取消
          </button>
          <button
            onClick={submit}
            disabled={disabled}
            className="min-w-[120px] rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "创建中…" : "确认创建"}
          </button>
        </div>
      </div>
    </div>
  );
}

function MdbRow({
  lib,
  busy,
  onScan,
  onDelete,
  onBrowse,
}: {
  lib: MdbLibrary;
  busy: boolean;
  onScan: () => void;
  onDelete: () => void;
  onBrowse: () => void;
}) {
  const poster = useImage(firstImage(lib.posters) || lib.poster, 200);
  return (
    <div className="grid grid-cols-[52px_minmax(0,1.3fr)_minmax(0,2fr)_110px_120px_190px] items-center gap-3 border-b border-white/[0.04] px-4 py-3 last:border-b-0 hover:bg-white/[0.02]">
      <div className="h-[64px] w-[46px] overflow-hidden rounded-md bg-white/[0.05]">
        {poster ? (
          <img src={poster} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[10px] text-white/20">
            无图
          </div>
        )}
      </div>
      <div className="min-w-0">
        <div className="truncate text-[12.5px] font-medium text-white/85">{lib.name}</div>
        <div className="mt-0.5 text-[10.5px] text-white/30">
          {lib.refresh_disabled ? "已暂停自动刷新" : "自动刷新已开启"}
        </div>
      </div>
      <div className="min-w-0 space-y-0.5">
        {(lib.dir_list ?? []).map((dir) => (
          <div key={dir} className="truncate text-[11px] text-white/40" title={dir}>
            {dir}
          </div>
        ))}
      </div>
      <div>
        <span className="rounded bg-white/[0.07] px-2 py-0.5 text-[10.5px] text-white/55">
          {lib.category === "Movie" ? "电影" : lib.category === "TV" ? "剧集" : lib.category}
        </span>
      </div>
      <div className="text-[11px] text-white/40">{fmtTime(lib.last_update_time)}</div>
      <div className="flex items-center justify-end gap-2">
        <Button onClick={onBrowse}>浏览</Button>
        <Button onClick={onScan} disabled={busy}>
          {busy ? "提交中…" : "扫描"}
        </Button>
        <Button onClick={onDelete} disabled={busy} variant="danger">
          删除
        </Button>
      </div>
    </div>
  );
}

/* ---------- 用户 ---------- */

function UsersPanel() {
  const [items, setItems] = useState<ServerUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  function load() {
    setLoading(true);
    setError("");
    api
      .userList()
      .then((list) => {
        setItems(list ?? []);
        setLoading(false);
      })
      .catch((e) => {
        setError(String(e));
        setLoading(false);
      });
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div>
      <PanelHeader
        title="用户"
        desc="服务器账号与媒体库权限"
        extra={
          <Button onClick={load} disabled={loading}>
            刷新
          </Button>
        }
      />
      {error && (
        <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-2.5 text-[11.5px] text-red-300">{error}</div>
      )}
      {loading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-white/[0.04]" />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-white/[0.06]">
          <div className="grid grid-cols-[minmax(0,1fr)_100px_100px_150px_minmax(0,1.4fr)] items-center gap-3 border-b border-white/[0.06] bg-white/[0.03] px-4 py-2.5 text-[10.5px] font-medium uppercase tracking-wider text-white/30">
            <span>用户</span>
            <span>角色</span>
            <span>状态</span>
            <span>最近登录</span>
            <span>可访问媒体库</span>
          </div>
          {items.map((user) => (
            <div
              key={user.guid}
              className="grid grid-cols-[minmax(0,1fr)_100px_100px_150px_minmax(0,1.4fr)] items-center gap-3 border-b border-white/[0.04] px-4 py-3 last:border-b-0 hover:bg-white/[0.02]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[11px] font-semibold text-white/65">
                  {user.username.slice(0, 1).toUpperCase()}
                </span>
                <span className="truncate text-[12.5px] text-white/80">{user.username}</span>
              </div>
              <span
                className={`w-fit rounded px-2 py-0.5 text-[10.5px] ${
                  user.is_admin ? "bg-sky-500/15 text-sky-200" : "bg-white/[0.06] text-white/45"
                }`}
              >
                {user.is_admin ? "管理员" : "普通用户"}
              </span>
              <span
                className={`w-fit rounded px-2 py-0.5 text-[10.5px] ${
                  user.is_banned ? "bg-red-500/15 text-red-200" : "bg-emerald-500/10 text-emerald-200/80"
                }`}
              >
                {user.is_banned ? "已禁用" : "正常"}
              </span>
              <span className="text-[11px] text-white/40">{fmtTime(user.last_login_time)}</span>
              <span className="line-clamp-2 text-[11px] text-white/40">
                {(user.mediadb_list ?? []).map((lib) => lib.title).join("、") || "全部"}
              </span>
            </div>
          ))}
        </div>
      )}
      <p className="mt-3 text-[11px] leading-5 text-white/25">
        用户的创建、禁用与权限模板调整请在飞牛影视管理端完成。
      </p>
    </div>
  );
}

/* ---------- 服务器设置 ---------- */

function ServerPanel({ notify }: { notify: (msg: string) => void }) {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function load() {
    setError("");
    api
      .serverInfo()
      .then((value) => setInfo(value))
      .catch((e) => setError(String(e)));
  }

  useEffect(() => {
    load();
  }, []);

  async function rebuild() {
    if (!window.confirm("确定要重建搜索索引吗？重建期间搜索可能不可用。")) return;
    setBusy(true);
    try {
      await api.searchRebuild();
      notify("已开始重建搜索索引");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function scanAll() {
    setBusy(true);
    try {
      await api.mdbScanAll();
      notify("已开始扫描全部媒体库");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PanelHeader
        title="服务器设置"
        desc="当前连接的飞牛影视服务器"
        extra={
          <Button onClick={load}>
            刷新
          </Button>
        }
      />
      {error && (
        <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-2.5 text-[11.5px] text-red-300">{error}</div>
      )}
      {!info ? (
        <div className="h-52 animate-pulse rounded-2xl bg-white/[0.04]" />
      ) : (
        <Card className="mb-5">
          <InfoRow label="服务器名称" value={info.name} />
          <InfoRow label="区域" value={info.region === "CN" ? "中国大陆" : info.region} />
          <InfoRow label="界面语言" value={info.default_language} />
          <InfoRow label="文件监控" value={info.file_monitor ? "已开启" : "已关闭"} />
          <InfoRow
            label="GPU 硬件加速"
            value={info.gpu_acc ? (info.gpu_prefer ? "已开启（优先 GPU）" : "已开启") : "已关闭"}
          />
          <InfoRow label="CPU 解码" value={info.cpu_allow_decoding ? "允许" : "不允许"} />
          <InfoRow label="元数据目录" value={info.meta_dir} />
          <InfoRow label="转码缓存目录" value={info.mediasrv_cache_dir} />
          <InfoRow label="直链播放" value={info.direct_link_enable ? "已开启" : "已关闭"} />
          <InfoRow label="支持语言" value={(info.supported_languages ?? []).join("、")} />
        </Card>
      )}
      <Card>
        <div className="flex flex-wrap items-center gap-3 px-5 py-4">
          <Button onClick={scanAll} disabled={busy}>
            扫描全部媒体库
          </Button>
          <Button onClick={rebuild} disabled={busy} variant="danger">
            重建搜索索引
          </Button>
          <span className="text-[11px] text-white/25">
            服务器名称、转码与网络等高级设置请在飞牛影视管理端修改。
          </span>
        </div>
      </Card>
    </div>
  );
}

/* ---------- TMDB 图片源 ---------- */

function TmdbPanel({ notify }: { notify: (msg: string) => void }) {
  const [apiKey, setApiKey] = useState("");
  const [proxy, setProxy] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .getTmdbSettings()
      .then((value) => {
        setApiKey(value.apiKey ?? "");
        setProxy(value.proxy ?? "");
        setHasKey(Boolean(value.hasKey));
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);

  async function save(withTest: boolean) {
    setBusy(withTest ? "test" : "save");
    setError("");
    try {
      await api.saveTmdbSettings(apiKey, proxy);
      setHasKey(Boolean(apiKey.trim()));
      if (withTest) {
        await api.testTmdb();
        notify("TMDB 连接成功");
      } else {
        notify("TMDB 设置已保存");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  async function clear() {
    if (!window.confirm("确定清除 TMDB API Key 与代理设置？")) return;
    setBusy("clear");
    setError("");
    try {
      await api.clearTmdbSettings();
      setApiKey("");
      setProxy("");
      setHasKey(false);
      notify("TMDB 设置已清除");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <div>
      <PanelHeader
        title="TMDB 高清图"
        desc="为首页轮播与详情页提供高清背景图、海报"
        extra={
          <span
            className={`rounded-full px-2.5 py-1 text-[10.5px] ${
              hasKey
                ? "bg-emerald-500/10 text-emerald-200/80"
                : "bg-white/[0.06] text-white/35"
            }`}
          >
            {hasKey ? "已配置" : "未配置"}
          </span>
        }
      />

      <Card className="max-w-[640px]">
        <div className="space-y-4 px-5 py-5">
          <label className="block">
            <span className="mb-1.5 block text-[12px] text-white/50">API Key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="TMDB v3 API Key 或 v4 Bearer Token"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[13px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/25 focus:ring-sky-400/50"
            />
            <span className="mt-1.5 block text-[11px] leading-5 text-white/30">
              在 themoviedb.org 的「设置 → API」中创建。v3 Key 与 v4 Token 均支持。
            </span>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[12px] text-white/50">HTTP 代理（可选）</span>
            <input
              value={proxy}
              onChange={(e) => setProxy(e.target.value)}
              placeholder="http://127.0.0.1:7890"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[13px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/25 focus:ring-sky-400/50"
            />
            <span className="mt-1.5 block text-[11px] leading-5 text-white/30">
              国内网络访问 TMDB 需要代理；留空则直连。
            </span>
          </label>

          {error && (
            <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[11.5px] text-red-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              onClick={() => save(false)}
              disabled={loading || Boolean(busy)}
              className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy === "save" ? "保存中…" : "保存"}
            </button>
            <button
              onClick={() => save(true)}
              disabled={loading || Boolean(busy) || !apiKey.trim()}
              className="rounded-full bg-white/[0.06] px-4 py-2 text-[12px] font-medium text-white/70 ring-1 ring-inset ring-white/[0.06] transition hover:bg-white/[0.12] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy === "test" ? "测试中…" : "保存并测试"}
            </button>
            {hasKey && (
              <Button onClick={clear} disabled={Boolean(busy)} variant="danger">
                {busy === "clear" ? "清除中…" : "清除"}
              </Button>
            )}
          </div>
        </div>
      </Card>

      <p className="mt-3 max-w-[640px] text-[11px] leading-5 text-white/25">
        未配置或 TMDB 请求失败时，客户端会自动回退到飞牛服务器提供的背景图与海报。
        首页轮播仅使用背景图/海报，不再使用播放预览截图。
      </p>
    </div>
  );
}

/* ---------- 任务计划 ---------- */

const TASK_NAMES: Record<string, string> = {
  TaskItemScrap: "媒体条目刮削",
  TaskSubtitleExtra: "字幕提取",
  TaskFileMonitor: "文件监控",
  TaskMediaLibraryScan: "媒体库扫描",
  TaskSchedule: "定时任务",
  TaskItemScrapSub: "字幕刮削",
  TaskRefresh: "刷新元数据",
};

function TasksPanel() {
  const [schedule, setSchedule] = useState<ScheduleTask[]>([]);
  const [running, setRunning] = useState<ScheduleTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [nextSchedule, nextRunning] = await Promise.all([
          api.taskScheduleList(),
          api.taskRunning(),
        ]);
        if (cancelled) return;
        setSchedule(nextSchedule ?? []);
        setRunning(nextRunning ?? []);
        setError("");
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    const timer = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return (
    <div>
      <PanelHeader
        title="任务计划"
        desc="服务器后台任务与执行状态，每 5 秒自动刷新"
      />
      {error && (
        <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-2.5 text-[11.5px] text-red-300">{error}</div>
      )}

      <div className="mb-7">
        <div className="mb-2.5 flex items-center gap-2 text-[12px] font-medium text-white/65">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          正在运行
          <span className="text-[10.5px] text-white/25">{running.length}</span>
        </div>
        {running.length > 0 ? (
          <div className="space-y-2">
            {running.map((task, index) => (
              <Card key={`${task.type}-${index}`} className="px-5 py-3.5">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-white/80">
                      {TASK_NAMES[task.type] ?? task.name ?? task.type}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-white/30">
                      {task.total_count > 0
                        ? `${task.finished_count} / ${task.total_count}`
                        : "处理中…"}
                    </div>
                  </div>
                  <span className="text-[11px] text-emerald-300/80">
                    {pace(task.finished_count, task.total_count)}%
                  </span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-emerald-400/80 transition-all"
                    style={{ width: `${pace(task.finished_count, task.total_count)}%` }}
                  />
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.05] bg-white/[0.02] px-5 py-4 text-[11.5px] text-white/30">
            当前没有正在运行的任务
          </div>
        )}
      </div>

      <div className="mb-2.5 text-[12px] font-medium text-white/65">定时任务</div>
      {loading ? (
        <div className="h-32 animate-pulse rounded-2xl bg-white/[0.04]" />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-white/[0.06]">
          <div className="grid grid-cols-[minmax(0,1.2fr)_90px_100px_150px_minmax(0,1fr)] items-center gap-3 border-b border-white/[0.06] bg-white/[0.03] px-4 py-2.5 text-[10.5px] font-medium uppercase tracking-wider text-white/30">
            <span>任务</span>
            <span>状态</span>
            <span>间隔</span>
            <span>最近执行</span>
            <span>本次进度</span>
          </div>
          {schedule.length === 0 ? (
            <div className="px-4 py-8 text-center text-[11.5px] text-white/30">暂无定时任务</div>
          ) : (
            schedule.map((task) => (
              <div
                key={task.name}
                className="grid grid-cols-[minmax(0,1.2fr)_90px_100px_150px_minmax(0,1fr)] items-center gap-3 border-b border-white/[0.04] px-4 py-3 last:border-b-0 hover:bg-white/[0.02]"
              >
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] text-white/80">
                    {TASK_NAMES[task.type] ?? task.type}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-white/25">{task.name}</div>
                </div>
                <span
                  className={`w-fit rounded px-2 py-0.5 text-[10.5px] ${
                    task.status
                      ? "bg-emerald-500/10 text-emerald-200/80"
                      : "bg-white/[0.06] text-white/35"
                  }`}
                >
                  {task.status ? "已启用" : "已停用"}
                </span>
                <span className="text-[11px] text-white/40">
                  {task.interval > 0 ? `${task.interval} 分钟` : "手动"}
                </span>
                <span className="text-[11px] text-white/40">
                  {fmtTime(task.last_run_end_time || task.last_run_start_time)}
                </span>
                <span className="text-[11px] text-white/40">
                  {task.total_count > 0
                    ? `${task.finished_count} / ${task.total_count}`
                    : "—"}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
