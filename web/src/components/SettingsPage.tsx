import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  api,
  type AuthDir,
  type FolderEntry,
  type GpuInfo,
  type MdbCreateInput,
  type MdbLibrary,
  type ScheduleTask,
  type ServerInfo,
  type ServerUser,
  type StorageVolume,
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
  | "tmdb"
  | "danmaku";

const GROUPS: Array<{ title: string; items: Array<{ id: Tab; label: string }> }> = [
  {
    title: "账号",
    items: [
      { id: "password", label: "修改密码" },
      { id: "playback", label: "播放偏好" },
      { id: "danmaku", label: "弹幕" },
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
        <h1 className="mb-6 text-[26px] font-bold tracking-tight text-white/95">设置</h1>
        {GROUPS.map((group) => (
          <div key={group.title} className="mb-6">
            <div className="mb-2 px-2.5 text-[11px] font-medium uppercase tracking-[0.16em] text-white/45">
              {group.title}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setCurrent(item.id)}
                  className={`flex w-full items-center rounded-lg px-2.5 py-2 text-left text-[14.5px] transition ${
                    current === item.id
                      ? "bg-white/[0.09] font-medium text-white"
                      : "text-white/55 hover:bg-white/[0.05] hover:text-white/85"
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
        {current === "tasks" && <TasksPanel notify={setToast} />}
        {current === "tmdb" && <TmdbPanel notify={setToast} />}
        {current === "danmaku" && <DanmakuPanel notify={setToast} />}
      </div>

      {toast && (
        <div className="fixed right-6 top-16 z-50 rounded-xl bg-sky-500/15 px-4 py-2.5 text-[14px] text-sky-100 ring-1 ring-inset ring-sky-400/25 backdrop-blur">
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
        <h2 className="text-[21px] font-semibold text-white/95">{title}</h2>
        {desc && <p className="mt-1 text-[13px] text-white/45">{desc}</p>}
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
      className={`rounded-full px-3.5 py-1.5 text-[14.5px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${styles}`}
    >
      {children}
    </button>
  );
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start gap-4 border-b border-white/[0.05] px-5 py-3.5 last:border-b-0">
      <span className="w-[128px] shrink-0 text-[14px] text-white/45">{label}</span>
      <span className="min-w-0 break-all text-[14.5px] text-white/75">{value}</span>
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
        <div className="text-[14.5px] font-medium text-white/80">{title}</div>
        <div className="mt-0.5 text-[14px] leading-5 text-white/45">{desc}</div>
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
        <span className="shrink-0 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[14.5px] text-emerald-200/80">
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
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.08] text-[16px] font-semibold text-white/70">
            {(username || "U").slice(0, 1).toUpperCase()}
          </span>
          <div>
            <div className="text-[14px] font-medium text-white/85">{username || "当前账号"}</div>
            <div className="text-[14px] text-white/45">密码修改后会自动保持登录</div>
          </div>
        </div>
        <div className="space-y-4 px-5 py-5">
          <label className="block">
            <span className="mb-1.5 block text-[14px] text-white/45">新密码</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 6 位字符"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[14px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/35 focus:ring-sky-400/50"
            />
            {tooShort && <span className="mt-1 block text-[14px] text-amber-300/80">密码至少需要 6 位</span>}
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[14px] text-white/45">确认新密码</span>
            <input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
              placeholder="再次输入新密码"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[14px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/35 focus:ring-sky-400/50"
            />
            {mismatch && <span className="mt-1 block text-[14px] text-amber-300/80">两次输入的密码不一致</span>}
          </label>
          {error && (
            <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[14.5px] text-red-300">{error}</div>
          )}
          <div className="flex items-center gap-3 pt-1">
            <button
              onClick={submit}
              disabled={!canSave}
              className="rounded-full bg-white px-5 py-2 text-[14px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? "保存中…" : "保存新密码"}
            </button>
            <span className="text-[14px] text-white/35">修改后其他设备需要重新登录</span>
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
        <div className="px-5 pb-1 pt-4 text-[14px] font-medium text-white/70">关闭窗口时</div>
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
                <span className="text-[14.5px] font-medium text-white/80">{option.title}</span>
              </div>
              <div className="mt-1 pl-4 text-[14px] text-white/45">{option.desc}</div>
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
      <p className="mt-3 text-[14px] leading-5 text-white/35">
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
      <span className="text-[14.5px] font-medium text-white/80">{label}</span>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  );
}

function AppearancePanel() {
  const appearance = useAppearance();

  return (
    <div>
      <h2 className="text-[21px] font-semibold text-white/95">账号 - 外观</h2>

      <section className="mt-7">
        <h3 className="text-[14.5px] font-semibold text-white/80">主题模式</h3>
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
                  <span className="text-[14px] font-medium text-white/80">{option.label}</span>
                </div>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[14px] leading-5 text-white/40">
          浅色模式仅应用于首页以外的界面，首页始终保持沉浸式深色。
        </p>
      </section>

      <section className="mt-9">
        <h3 className="text-[14.5px] font-semibold text-white/80">卡片样式</h3>
        <div className="mt-4 max-w-[680px] rounded-2xl border border-white/[0.08] bg-white/[0.02] p-7">
          <div className="flex flex-col items-center">
            <div className="keep-colors relative h-[276px] w-[184px] overflow-hidden rounded-xl bg-gradient-to-b from-[#4b7fa8] via-[#42566b] to-[#232a33] shadow-2xl shadow-black/40">
              {appearance.rating && (
                <span className="absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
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
                <span className="absolute bottom-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[9px] text-white/90">
                  已看
                </span>
              )}
              {appearance.resolution && (
                <div className="absolute bottom-2 right-2 flex gap-1">
                  <span className="rounded bg-black/60 px-1.5 py-0.5 text-[9px] text-white/90">4K</span>
                  <span className="rounded bg-black/60 px-1.5 py-0.5 text-[9px] text-white/70">1080</span>
                </div>
              )}
            </div>
            <div className="mt-2.5 h-4 text-[12px] font-medium text-white/50">
              {[
                appearance.year ? "2024" : "",
                appearance.type ? "剧集" : "",
                appearance.rating ? "★ 8.6" : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>

          <div className="mt-5 divide-y divide-white/[0.06] border-t border-white/[0.06]">
            <CardStyleRow
              label="年份"
              checked={appearance.year}
              onChange={(value) => setAppearance({ year: value })}
            />
            <CardStyleRow
              label="类型"
              checked={appearance.type}
              onChange={(value) => setAppearance({ type: value })}
            />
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
        <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-2.5 text-[14.5px] text-red-300">{error}</div>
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
          <div className="grid grid-cols-[52px_minmax(0,1.3fr)_minmax(0,2fr)_110px_120px_190px] items-center gap-3 border-b border-white/[0.06] bg-white/[0.03] px-4 py-2.5 text-[12.5px] font-medium uppercase tracking-wider text-white/45">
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
      <p className="mt-3 text-[14px] leading-5 text-white/35">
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
    color: "from-emerald-400/35 via-emerald-500/20 to-teal-500/10 text-emerald-200",
    icon: (
      <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
        <path d="M7.5 4.5v15M16.5 4.5v15" />
        <path d="M3 9h4.5M3 15h4.5M16.5 9H21M16.5 15H21" />
      </svg>
    ),
  },
  {
    value: "TV",
    label: "电视节目",
    desc: "电视剧、综艺等",
    color: "from-violet-400/35 via-violet-500/20 to-indigo-500/10 text-violet-200",
    icon: (
      <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="7" width="18" height="12.5" rx="2.5" />
        <path d="M8.5 3.5L12 7l3.5-3.5" />
        <path d="M8.5 22h7M12 19.5V22" />
      </svg>
    ),
  },
  {
    value: "Mix",
    label: "混合影片",
    desc: "电影和电视节目",
    color: "from-amber-300/35 via-amber-400/20 to-orange-500/10 text-amber-200",
    icon: (
      <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="5" width="13" height="13" rx="2.5" />
        <rect x="8" y="9" width="13" height="11" rx="2.5" />
        <path d="M13.2 12.8l2.6 1.7-2.6 1.7z" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    value: "IPTV",
    label: "电视直播",
    desc: "M3U8流媒体播放",
    color: "from-rose-400/35 via-pink-500/20 to-fuchsia-500/10 text-rose-200",
    icon: (
      <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="2.2" />
        <path d="M8.3 8.3a5.2 5.2 0 000 7.4M15.7 8.3a5.2 5.2 0 010 7.4" />
        <path d="M5.4 5.4a9.3 9.3 0 000 13.2M18.6 5.4a9.3 9.3 0 010 13.2" />
      </svg>
    ),
  },
  {
    value: "Others",
    label: "其他视频",
    desc: "个人视频、课程等",
    color: "from-sky-400/35 via-cyan-500/20 to-blue-500/10 text-sky-200",
    icon: (
      <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4.5" width="18" height="15" rx="3" />
        <path d="M10.2 9.2l5 2.8-5 2.8z" fill="currentColor" stroke="none" />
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
        <span className="text-[14.5px] font-semibold text-white/75">{title}</span>
        {extra}
      </div>
      {desc && <p className="mb-2.5 text-[14.5px] leading-5 text-white/45">{desc}</p>}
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
        <div className="text-[14.5px] font-medium text-white/75">{title}</div>
        <div className="mt-0.5 text-[14px] leading-5 text-white/45">{desc}</div>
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
  const [pickerOpen, setPickerOpen] = useState(false);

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

  function addDir(value: string) {
    const next = value.trim().replace(/\/+$/, "");
    if (next && !dirs.includes(next)) setDirs((current) => [...current, next]);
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
    "h-10 w-full rounded-lg bg-white/[0.06] px-3 text-[14px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.08] transition placeholder:text-white/35 focus:ring-sky-400/50";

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
                    className={`relative flex min-h-[112px] flex-col items-start justify-center gap-2 rounded-2xl border px-4 py-3.5 text-left transition ${
                      active
                        ? "border-sky-400/80 bg-sky-400/[0.08] shadow-[0_0_0_1px_rgba(56,189,248,.55),0_8px_28px_-14px_rgba(56,189,248,.7)]"
                        : "border-white/[0.07] hover:border-white/15 hover:bg-white/[0.04]"
                    }`}
                  >
                    {active && (
                      <span className="absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-sky-400 text-black">
                        <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="3.2">
                          <path d="M5 12.5l4.5 4.5L19 7" />
                        </svg>
                      </span>
                    )}
                    <span
                      className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-inset ring-white/10 ${option.color}`}
                    >
                      {option.icon}
                    </span>
                    <span className="text-[14px] font-semibold text-white/90">{option.label}</span>
                    <span className="text-[14.5px] leading-4 text-white/45">{option.desc}</span>
                  </button>
                );
              })}
            </div>
            {isOthers && (
              <p className="mt-2.5 text-[14.5px] leading-5 text-white/45">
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
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[14px] text-white/35">
                {name.length} / 32
              </span>
            </div>
            {nameError && (
              <p className="mt-1.5 text-[14px] text-red-300">{nameError}</p>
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
                      className={`flex h-[72px] flex-col items-center justify-center gap-1.5 rounded-xl border text-[14px] transition ${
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
                  {urlError && <p className="mt-1.5 text-[14px] text-red-300">{urlError}</p>}
                  <div className="mt-3">
                    <span className="mb-1.5 block text-[14px] text-white/50">刷新间隔</span>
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
                    <p className="mt-1.5 text-[14px] leading-5 text-white/40">
                      用于后续自动刷新 M3U 频道列表。
                    </p>
                  </div>
                </FieldBlock>
              )}

              {importType === "upload" && (
                <FieldBlock title="直播源文件">
                  {sourceFile ? (
                    <div className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.05] px-3.5 py-3">
                      <span className="truncate text-[14.5px] text-white/70">{sourceFile.name}</span>
                      <button
                        type="button"
                        onClick={() => setSourceFile(null)}
                        className="shrink-0 text-[14px] text-white/40 hover:text-white/75"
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
                      <p className="text-[14px] text-white/45">
                        {dragging ? "拖拽 txt/m3u 文件到此处即可上传" : "拖拽文件到此处，当前仅支持 txt/m3u 格式"}
                      </p>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-white/[0.07] px-3 py-1.5 text-[14px] text-white/65">
                          从本地上传
                        </span>
                        <span className="rounded-full bg-white/[0.07] px-3 py-1.5 text-[14px] text-white/65">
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
                    className="mt-2 text-[14px] text-white/40 hover:text-white/75"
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
                    className="w-full resize-y rounded-lg bg-white/[0.06] px-3 py-2.5 text-[14px] leading-6 text-white/85 outline-none ring-1 ring-inset ring-white/[0.08] transition placeholder:text-white/35 focus:ring-sky-400/50"
                  />
                  {contentError && <p className="mt-1.5 text-[14px] text-red-300">{contentError}</p>}
                </FieldBlock>
              )}
            </>
          ) : (
            <>
              <FieldBlock title="媒体文件夹">
                <p className="mb-2.5 text-[14px] leading-5 text-white/45">
                  在服务器已授权的目录中选择媒体文件夹；如需新增授权目录，请前往 NAS【系统设置 - 应用 - 影视】中配置。
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {dirs.map((dir) => (
                    <span
                      key={dir}
                      className="flex max-w-full items-center gap-2 rounded-lg border border-white/[0.06] bg-white/[0.06] px-2.5 py-1.5 text-[14.5px] text-white/70"
                    >
                      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-sky-400" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M3.5 7.5A2.5 2.5 0 016 5h3l2 2h7a2.5 2.5 0 012.5 2.5v7A2.5 2.5 0 0118 19H6a2.5 2.5 0 01-2.5-2.5z" />
                      </svg>
                      <span className="truncate">{dir}</span>
                      <button
                        type="button"
                        onClick={() => setDirs(dirs.filter((item) => item !== dir))}
                        aria-label="移除"
                        className="shrink-0 text-white/45 hover:text-white/80"
                      >
                        <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    title="添加媒体文件夹"
                    onClick={() => setPickerOpen(true)}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-white/20 bg-white/[0.04] text-white/60 transition hover:border-sky-400/60 hover:bg-sky-400/10 hover:text-sky-300"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>
                </div>
              </FieldBlock>

              <div className="overflow-hidden rounded-2xl bg-white/[0.03] ring-1 ring-inset ring-white/[0.04]">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((value) => !value)}
                  className="flex w-full items-center justify-between px-4 py-3.5 text-left"
                >
                  <span className="text-[14.5px] font-semibold text-white/75">高级设置</span>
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
                      <div className="text-[14.5px] font-medium text-white/75">文件过滤</div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[14px] text-white/55">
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
                          className="h-8 w-[72px] rounded-md bg-white/[0.06] px-2 text-center text-[14px] text-white/80 outline-none ring-1 ring-inset ring-white/[0.08] disabled:opacity-40"
                        />
                        <span>MB 的视频文件</span>
                      </div>
                      {skipError && <p className="mt-1.5 text-[14px] text-red-300">{skipError}</p>}
                    </div>
                    {!isOthers && (
                      <div className="py-4">
                        <div className="text-[14.5px] font-medium text-white/75">媒体元数据下载语言</div>
                        <p className="mt-0.5 text-[14px] leading-5 text-white/45">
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
                            <div className="text-[14.5px] font-medium text-white/75">字幕下载语言</div>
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
                        className={`h-[46px] min-w-[180px] rounded-lg border px-4 text-[14px] transition ${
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
            <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[14.5px] text-red-300">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.06] px-5 py-3.5">
          <button
            onClick={onClose}
            disabled={busy}
            className="min-w-[120px] rounded-full bg-white/[0.06] px-4 py-2 text-[14px] font-medium text-white/70 transition hover:bg-white/[0.12] hover:text-white disabled:opacity-40"
          >
            取消
          </button>
          <button
            onClick={submit}
            disabled={disabled}
            className="min-w-[120px] rounded-full bg-white px-4 py-2 text-[14px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "创建中…" : "确认创建"}
          </button>
        </div>
      </div>

      {pickerOpen && (
        <FolderPickerModal
          onClose={() => setPickerOpen(false)}
          onPick={(path) => {
            addDir(path);
            setPickerOpen(false);
          }}
        />
      )}
    </div>
  );
}

const FOLDER_CHEVRON = (
  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M9 6l6 6-6 6" />
  </svg>
);

function FolderPickerModal({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (path: string) => void;
}) {
  const [authDirs, setAuthDirs] = useState<AuthDir[]>([]);
  const [vols, setVols] = useState<StorageVolume[]>([]);
  const [volume, setVolume] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [children, setChildren] = useState<Record<string, FolderEntry[]>>({});
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.serverAuthorizedDirs(), api.serverAllVols().catch(() => null)])
      .then(([dirs, volData]) => {
        if (cancelled) return;
        const list = dirs?.authDirList ?? [];
        setAuthDirs(list);
        setVols(volData?.vols ?? []);
        const first = list
          .map((dir) => Number(dir.path.match(/^\/vol(\d+)/)?.[1] ?? NaN))
          .find((value) => !Number.isNaN(value));
        setVolume(first ?? null);
      })
      .catch((e) => setError(String(e)))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const volumeIndexes = Array.from(
    new Set(
      authDirs
        .map((dir) => Number(dir.path.match(/^\/vol(\d+)/)?.[1] ?? NaN))
        .filter((value) => !Number.isNaN(value)),
    ),
  ).sort((a, b) => a - b);

  const volumeDirs = authDirs.filter(
    (dir) => Number(dir.path.match(/^\/vol(\d+)/)?.[1] ?? NaN) === volume,
  );

  function volumeLabel(index: number) {
    return `存储空间 ${index}`;
  }

  async function toggle(path: string) {
    if (expanded[path]) {
      setExpanded((current) => ({ ...current, [path]: false }));
      return;
    }
    setExpanded((current) => ({ ...current, [path]: true }));
    if (children[path]) return;
    setLoadingPaths((current) => ({ ...current, [path]: true }));
    try {
      const list = await api.serverPath(path);
      setChildren((current) => ({
        ...current,
        [path]: (list ?? []).filter((entry) => entry.is_dir),
      }));
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingPaths((current) => ({ ...current, [path]: false }));
    }
  }

  function renderChildren(path: string, depth: number): ReactNode {
    const rows = children[path] ?? [];
    return rows.map((entry) => {
      const childPath = `${path.replace(/\/+$/, "")}/${entry.filename}`;
      const open = !!expanded[childPath];
      return (
        <div key={childPath}>
          <div
            className={`flex items-center rounded-lg text-[14.5px] ${
              selected === childPath
                ? "bg-sky-500/20 text-sky-100"
                : "text-white/65 hover:bg-white/[0.04]"
            }`}
            style={{ paddingLeft: 10 + depth * 18 }}
          >
            <button
              type="button"
              onClick={() => toggle(childPath)}
              className={`flex h-8 w-6 shrink-0 items-center justify-center text-white/45 transition hover:text-white/80 ${
                open ? "rotate-90" : ""
              }`}
              aria-label="展开"
            >
              {FOLDER_CHEVRON}
            </button>
            <button
              type="button"
              onClick={() => setSelected(childPath)}
              className="flex min-w-0 flex-1 items-center gap-2 py-2 pr-2 text-left"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-sky-400" fill="none" stroke="currentColor" strokeWidth="1.7">
                <path d="M3.5 7.5A2.5 2.5 0 016 5h3l2 2h7a2.5 2.5 0 012.5 2.5v7A2.5 2.5 0 0118 19H6a2.5 2.5 0 01-2.5-2.5z" />
              </svg>
              <span className="truncate">{entry.filename}</span>
            </button>
          </div>
          {open && renderChildren(childPath, depth + 1)}
        </div>
      );
    });
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-[min(640px,calc(100vh-80px))] w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1b1d23] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] px-5 py-4">
          <h3 className="text-[16px] font-semibold text-white/95">选择媒体文件夹</h3>
          <button
            onClick={onClose}
            aria-label="关闭"
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/40 transition hover:bg-white/[0.08] hover:text-white/80"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <div className="w-[190px] shrink-0 border-r border-white/[0.06] bg-white/[0.02] p-2">
            <div className="mb-1 px-2 py-1.5 text-[12.5px] font-medium uppercase tracking-wider text-white/40">
              存储空间
            </div>
            {volumeIndexes.length === 0 && (
              <div className="px-2 py-3 text-[14px] leading-5 text-white/40">
                暂无已授权目录
              </div>
            )}
            {volumeIndexes.map((index) => (
              <button
                key={index}
                type="button"
                onClick={() => {
                  setVolume(index);
                  setSelected("");
                  setExpanded({});
                }}
                className={`mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[14.5px] transition ${
                  volume === index
                    ? "bg-sky-500/15 text-sky-100"
                    : "text-white/55 hover:bg-white/[0.05] hover:text-white/80"
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <rect x="3" y="5" width="18" height="14" rx="2.5" />
                  <path d="M7 5v14" />
                </svg>
                {volumeLabel(index)}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            <div className="mb-1.5 flex items-center gap-2 rounded-lg bg-white/[0.03] px-3 py-2">
              <span className="text-[14px] font-medium text-white/70">
                {volume === null ? "请选择存储空间" : volumeLabel(volume)}
              </span>
              <span className="text-[14.5px] text-white/35">已授权目录</span>
            </div>
            {loading ? (
              <div className="h-24 animate-pulse rounded-lg bg-white/[0.04]" />
            ) : volumeDirs.length === 0 ? (
              <div className="px-3 py-8 text-center text-[14.5px] text-white/40">
                该存储空间下没有已授权的媒体目录
              </div>
            ) : (
              volumeDirs.map((dir) => {
                const path = dir.path.replace(/\/+$/, "");
                const open = !!expanded[path];
                return (
                  <div key={path}>
                    <div
                      className={`flex items-center rounded-lg text-[14.5px] ${
                        selected === path
                          ? "bg-sky-500/20 text-sky-100"
                          : "text-white/70 hover:bg-white/[0.04]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggle(path)}
                        className={`flex h-9 w-7 shrink-0 items-center justify-center text-white/45 transition hover:text-white/80 ${
                          open ? "rotate-90" : ""
                        }`}
                        aria-label="展开"
                      >
                        {FOLDER_CHEVRON}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelected(path)}
                        className="flex min-w-0 flex-1 items-center gap-2 py-2 pr-2 text-left"
                      >
                        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-sky-400" fill="none" stroke="currentColor" strokeWidth="1.7">
                          <path d="M3.5 7.5A2.5 2.5 0 016 5h3l2 2h7a2.5 2.5 0 012.5 2.5v7A2.5 2.5 0 0118 19H6a2.5 2.5 0 01-2.5-2.5z" />
                        </svg>
                        <span className="truncate">{path.split("/").pop() || path}</span>
                        {loadingPaths[path] && (
                          <span className="text-[14px] text-white/40">加载中…</span>
                        )}
                      </button>
                    </div>
                    {open && renderChildren(path, 1)}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {error && (
          <div className="shrink-0 border-t border-white/[0.06] px-5 py-2 text-[14px] text-red-300">
            {error}
          </div>
        )}

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3.5">
          <span className="min-w-0 truncate text-[14px] text-white/45">
            {selected || "未选择文件夹"}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="min-w-[100px] rounded-full bg-white/[0.06] px-4 py-2 text-[14px] font-medium text-white/70 transition hover:bg-white/[0.12] hover:text-white"
            >
              取消
            </button>
            <button
              onClick={() => selected && onPick(selected)}
              disabled={!selected}
              className="min-w-[100px] rounded-full bg-white px-4 py-2 text-[14px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              选择
            </button>
          </div>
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
          <div className="flex h-full w-full items-center justify-center text-[14px] text-white/20">
            无图
          </div>
        )}
      </div>
      <div className="min-w-0">
        <div className="truncate text-[14.5px] font-medium text-white/85">{lib.name}</div>
        <div className="mt-0.5 text-[14.5px] text-white/40">
          {lib.refresh_disabled ? "已暂停自动刷新" : "自动刷新已开启"}
        </div>
      </div>
      <div className="min-w-0 space-y-0.5">
        {(lib.dir_list ?? []).map((dir) => (
          <div key={dir} className="truncate text-[14px] text-white/40" title={dir}>
            {dir}
          </div>
        ))}
      </div>
      <div>
        <span className="rounded bg-white/[0.07] px-2 py-0.5 text-[12px] text-white/65">
          {lib.category === "Movie" ? "电影" : lib.category === "TV" ? "剧集" : lib.category}
        </span>
      </div>
      <div className="text-[14px] text-white/40">{fmtTime(lib.last_update_time)}</div>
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
  const [libraries, setLibraries] = useState<MdbLibrary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<"create" | "default" | "edit" | null>(null);
  const [editing, setEditing] = useState<ServerUser | null>(null);

  function load() {
    setLoading(true);
    setError("");
    Promise.all([api.userList(), api.mdbList().catch(() => [] as MdbLibrary[])])
      .then(([list, libs]) => {
        setItems(list ?? []);
        setLibraries(libs ?? []);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
  }, []);

  function permissionText(user: ServerUser) {
    if (user.is_admin) return "全部";
    switch (user.media_permission) {
      case 0:
        return "不可访问";
      case 2:
        return "全部";
      default:
        return (user.mediadb_list ?? []).map((lib) => lib.title).join("、") || "部分媒体库";
    }
  }

  function nasName(user: ServerUser) {
    const list = user.sources ?? [];
    return (
      list.find((source) => source.source === "Trim-NAS")?.source_name ??
      list[0]?.source_name ??
      "—"
    );
  }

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
        <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-2.5 text-[14.5px] text-red-300">{error}</div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          onClick={() => {
            setEditing(null);
            setDialog("create");
          }}
          className="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-[14px] font-medium text-white transition hover:bg-sky-400"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M12 5v14M5 12h14" />
          </svg>
          新增用户
        </button>
        <button
          onClick={() => setDialog("default")}
          className="flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-3.5 py-2 text-[14px] font-medium text-white/70 transition hover:bg-white/[0.1] hover:text-white"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 00.34 1.87l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.7 1.7 0 00-1.87-.34 1.7 1.7 0 00-1 1.55V21a2 2 0 11-4 0v-.09a1.7 1.7 0 00-1.1-1.55 1.7 1.7 0 00-1.88.34l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.7 1.7 0 00.34-1.87 1.7 1.7 0 00-1.55-1H3a2 2 0 110-4h.09a1.7 1.7 0 001.55-1.1 1.7 1.7 0 00-.34-1.88l-.06-.06a2 2 0 112.83-2.83l.06.06a1.7 1.7 0 001.87.34H9a1.7 1.7 0 001-1.55V3a2 2 0 114 0v.09a1.7 1.7 0 001 1.55 1.7 1.7 0 001.88-.34l.06-.06a2 2 0 112.83 2.83l-.06.06a1.7 1.7 0 00-.34 1.87V9a1.7 1.7 0 001.55 1H21a2 2 0 110 4h-.09a1.7 1.7 0 00-1.51 1z" />
          </svg>
          新用户默认权限设置
        </button>
      </div>

      {loading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-white/[0.04]" />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-white/[0.06]">
          <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_140px_150px_60px] items-center gap-3 border-b border-white/[0.06] bg-white/[0.03] px-4 py-2.5 text-[12.5px] font-medium uppercase tracking-wider text-white/45">
            <span>用户名</span>
            <span>可访问媒体库</span>
            <span>NAS 账号登录</span>
            <span>最近访问</span>
            <span className="text-right">操作</span>
          </div>
          {items.map((user) => (
            <div
              key={user.guid}
              className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_140px_150px_60px] items-center gap-3 border-b border-white/[0.04] px-4 py-3 last:border-b-0 hover:bg-white/[0.02]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.1] text-[14px] font-semibold text-white/70">
                  {user.username.slice(0, 1).toUpperCase()}
                </span>
                <span className="truncate text-[14.5px] font-medium text-white/85">{user.username}</span>
                {!!user.is_admin && (
                  <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[12px] text-sky-200">
                    管理员
                  </span>
                )}
                {!!user.is_banned && (
                  <span className="shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 text-[12px] text-red-200">
                    已禁用
                  </span>
                )}
              </div>
              <span className="truncate text-[14.5px] text-white/45" title={permissionText(user)}>
                {permissionText(user)}
              </span>
              <span className="truncate text-[14.5px] text-white/45">{nasName(user)}</span>
              <span className="text-[14px] text-white/40">{fmtTime(user.last_login_time)}</span>
              <div className="flex justify-end">
                <button
                  onClick={() => {
                    setEditing(user);
                    setDialog("edit");
                  }}
                  aria-label={`编辑 ${user.username}`}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-white/45 transition hover:bg-white/[0.08] hover:text-white/80"
                >
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M4 20h4L19 9l-4-4L4 16z" />
                    <path d="M13.5 6.5l4 4" />
                  </svg>
                </button>
              </div>
            </div>
          ))}
          {items.length === 0 && (
            <div className="px-4 py-10 text-center text-[14.5px] text-white/40">暂无用户</div>
          )}
        </div>
      )}
      <p className="mt-3 text-[14px] leading-5 text-white/35">
        用户可访问的媒体库范围在此设置；NAS 账号登录信息来自服务器授权。
      </p>

      {dialog === "create" && (
        <UserEditDialog
          libraries={libraries}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            load();
          }}
        />
      )}
      {dialog === "edit" && editing && (
        <UserEditDialog
          user={editing}
          libraries={libraries}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            load();
          }}
        />
      )}
      {dialog === "default" && (
        <DefaultPermissionDialog
          libraries={libraries}
          onClose={() => setDialog(null)}
          onSaved={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/* ---------- 用户权限编辑 ---------- */

function PermissionRadio({
  checked,
  onChange,
  title,
  desc,
}: {
  checked: boolean;
  onChange: () => void;
  title: string;
  desc?: string;
}) {
  return (
    <button type="button" onClick={onChange} className="flex w-full items-center gap-3 py-2 text-left">
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition ${
          checked ? "border-sky-400 bg-sky-400" : "border-white/25"
        }`}
      >
        {checked && <span className="h-1.5 w-1.5 rounded-full bg-black" />}
      </span>
      <span className="min-w-0">
        <span className="text-[14.5px] font-medium text-white/85">{title}</span>
        {desc && <span className="ml-2 text-[14px] text-white/40">{desc}</span>}
      </span>
    </button>
  );
}

function LibraryCheckList({
  libraries,
  selected,
  onToggle,
}: {
  libraries: MdbLibrary[];
  selected: string[];
  onToggle: (guid: string) => void;
}) {
  return (
    <div className="mt-2 max-h-[200px] overflow-y-auto rounded-xl border border-white/[0.06] bg-white/[0.02] p-2">
      {libraries.length === 0 && (
        <div className="px-2 py-4 text-[14px] text-white/40">暂无媒体库</div>
      )}
      {libraries.map((lib) => {
        const active = selected.includes(lib.guid);
        return (
          <button
            key={lib.guid}
            type="button"
            onClick={() => onToggle(lib.guid)}
            className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/[0.04]"
          >
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                active ? "border-sky-400 bg-sky-400 text-black" : "border-white/25"
              }`}
            >
              {active && (
                <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="3.2">
                  <path d="M5 12.5l4.5 4.5L19 7" />
                </svg>
              )}
            </span>
            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-white/40" fill="none" stroke="currentColor" strokeWidth="1.6">
              <rect x="3" y="6" width="18" height="13" rx="2.5" />
              <path d="M8 6l2-2h4l2 2" />
            </svg>
            <span className="truncate text-[14px] text-white/70">{lib.name}</span>
          </button>
        );
      })}
    </div>
  );
}

const dialogInputClass =
  "h-10 w-full rounded-lg bg-white/[0.06] px-3 text-[14.5px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.08] transition placeholder:text-white/20 focus:ring-sky-400/50";

function UserEditDialog({
  user,
  libraries,
  onClose,
  onSaved,
}: {
  user?: ServerUser;
  libraries: MdbLibrary[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!user;
  const [username, setUsername] = useState(user?.username ?? "");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [permission, setPermission] = useState(user?.media_permission ?? 1);
  const [selected, setSelected] = useState<string[]>(
    (user?.mediadb_list ?? []).map((lib) => lib.guid),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // 新增用户时按服务器「新用户默认权限」初始化（官方行为）
  useEffect(() => {
    if (editing) return;
    let cancelled = false;
    api
      .userDefaultPermission()
      .then((value) => {
        if (cancelled || !value) return;
        setPermission(value.media_permission ?? 1);
        setSelected((value.mediadb_list ?? []).map((lib) => lib.guid));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [editing]);

  async function save() {
    if (!username.trim()) {
      setError("请输入用户名");
      return;
    }
    if (!editing && !password) {
      setError("请输入密码");
      return;
    }
    if (permission === 1 && selected.length === 0) {
      setError("请至少选择一个媒体库");
      return;
    }
    setBusy(true);
    setError("");
    const payload: Record<string, unknown> = {
      username: username.trim(),
      is_admin: user?.is_admin ?? 0,
      media_permission: permission,
      mediadb_list: permission === 1 ? selected : [],
    };
    if (password) payload.password = password;
    try {
      if (editing && user) await api.userUpdate(user.guid, payload);
      else await api.userCreate(payload);
      onSaved();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!user || user.is_admin) return;
    if (!window.confirm(`确定要删除用户「${user.username}」吗？`)) return;
    setBusy(true);
    try {
      await api.userDelete(user.guid);
      onSaved();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/60 p-6" onClick={() => !busy && onClose()}>
      <div
        className="w-full max-w-[560px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1b1d23] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
          <h3 className="text-[16px] font-semibold text-white/95">{editing ? "编辑用户" : "新增用户"}</h3>
          <button onClick={onClose} aria-label="关闭" className="flex h-7 w-7 items-center justify-center rounded-full text-white/40 hover:bg-white/[0.08] hover:text-white/80">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="max-h-[calc(100vh-220px)] space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <div className="mb-1.5 text-[14px] font-medium text-white/70">用户名</div>
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="请输入用户名" className={dialogInputClass} />
          </div>
          <div>
            <div className="mb-1.5 text-[14px] font-medium text-white/70">密码</div>
            <div className="relative">
              <input
                type={showPwd ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={editing ? "留空则不修改密码" : "请输入密码"}
                className={`${dialogInputClass} pr-10`}
              />
              <button type="button" onClick={() => setShowPwd((v) => !v)} aria-label="显示密码" className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
                  <circle cx="12" cy="12" r="2.6" />
                </svg>
              </button>
            </div>
          </div>
          <div>
            <div className="mb-1 text-[14px] font-medium text-white/70">可访问媒体库</div>
            <PermissionRadio checked={permission === 0} onChange={() => setPermission(0)} title="不允许访问任何媒体库" />
            <PermissionRadio checked={permission === 2} onChange={() => setPermission(2)} title="允许访问全部媒体库" desc="包含将来新增的媒体库" />
            <PermissionRadio checked={permission === 1} onChange={() => setPermission(1)} title="仅允许访问部分媒体库" />
            {permission === 1 && (
              <LibraryCheckList
                libraries={libraries}
                selected={selected}
                onToggle={(guid) =>
                  setSelected((current) =>
                    current.includes(guid) ? current.filter((item) => item !== guid) : [...current, guid],
                  )
                }
              />
            )}
          </div>
          {error && <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[14.5px] text-red-300">{error}</div>}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3.5">
          <div>
            {editing && user && !user.is_admin && (
              <button onClick={remove} disabled={busy} className="rounded-full px-3 py-2 text-[14px] text-red-300/80 transition hover:bg-red-500/10 hover:text-red-200">
                删除用户
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="rounded-full bg-white/[0.06] px-4 py-2 text-[14px] font-medium text-white/70 transition hover:bg-white/[0.12] hover:text-white">
              取消
            </button>
            <button
              onClick={save}
              disabled={busy}
              className="rounded-full bg-sky-500 px-5 py-2 text-[14px] font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
            >
              {busy ? "保存中…" : editing ? "保存" : "确定"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DefaultPermissionDialog({
  libraries,
  onClose,
  onSaved,
}: {
  libraries: MdbLibrary[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [permission, setPermission] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .userDefaultPermission()
      .then((value) => {
        setPermission(value?.media_permission ?? 1);
        setSelected((value?.mediadb_list ?? []).map((lib) => lib.guid));
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);

  async function save() {
    if (permission === 1 && selected.length === 0) {
      setError("请至少选择一个媒体库");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.userUpdateDefaultPermission({
        media_permission: permission,
        mediadb_list: permission === 1 ? selected : [],
      });
      onSaved();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/60 p-6" onClick={() => !busy && onClose()}>
      <div className="w-full max-w-[560px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1b1d23] shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
          <h3 className="text-[16px] font-semibold text-white/95">新注册用户默认权限</h3>
          <button onClick={onClose} aria-label="关闭" className="flex h-7 w-7 items-center justify-center rounded-full text-white/40 hover:bg-white/[0.08] hover:text-white/80">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="max-h-[calc(100vh-220px)] overflow-y-auto px-5 py-4">
          <p className="mb-3 text-[14.5px] leading-5 text-white/45">
            用于设置其他 NAS 用户首次登录影视应用时，所能访问的媒体库范围。以下为默认设置，每个用户的权限可在此基础上自定义修改。
          </p>
          {loading ? (
            <div className="h-28 animate-pulse rounded-xl bg-white/[0.04]" />
          ) : (
            <>
              <div className="mb-1 text-[14px] font-medium text-white/70">可访问媒体库</div>
              <PermissionRadio checked={permission === 0} onChange={() => setPermission(0)} title="不允许访问任何媒体库" />
              <PermissionRadio checked={permission === 2} onChange={() => setPermission(2)} title="允许访问全部媒体库" desc="包含将来新增的媒体库" />
              <PermissionRadio checked={permission === 1} onChange={() => setPermission(1)} title="仅允许访问部分媒体库" />
              {permission === 1 && (
                <LibraryCheckList
                  libraries={libraries}
                  selected={selected}
                  onToggle={(guid) =>
                    setSelected((current) => (current.includes(guid) ? current.filter((item) => item !== guid) : [...current, guid]))
                  }
                />
              )}
            </>
          )}
          {error && <div className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-[14.5px] text-red-300">{error}</div>}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-white/[0.06] px-5 py-3.5">
          <button onClick={onClose} className="rounded-full bg-white/[0.06] px-4 py-2 text-[14px] font-medium text-white/70 transition hover:bg-white/[0.12] hover:text-white">
            取消
          </button>
          <button onClick={save} disabled={busy || loading} className="rounded-full bg-sky-500 px-5 py-2 text-[14px] font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50">
            {busy ? "保存中…" : "确定"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- 服务器设置 ---------- */

const SERVER_LANG_LABEL: Record<string, string> = {
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  en: "English",
  ja: "日本語",
  ko: "한국어",
};

const SERVER_SELECT_CLASS =
  "h-10 w-full rounded-lg bg-white/[0.06] px-3 text-[14.5px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.08] transition focus:ring-sky-400/50 [&>option]:bg-[#1b1d23] [&>option]:text-white";

function formatStorageSize(bytes?: number) {
  const value = Number(bytes ?? 0);
  if (!value) return "—";
  const gb = value / 1024 ** 3;
  if (gb >= 1024) return `${(gb / 1024).toFixed(2)} TB`;
  return `${gb.toFixed(1)} GB`;
}

function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="mb-2.5 text-[14px] font-semibold text-white/85">{title}</h3>
      {children}
    </section>
  );
}

function SwitchRow({
  title,
  desc,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  desc?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3.5">
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-white/85">{title}</div>
        {desc && <div className="mt-1 text-[14.5px] leading-5 text-white/45">{desc}</div>}
      </div>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}

function ServerPanel({ notify }: { notify: (msg: string) => void }) {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [gpuList, setGpuList] = useState<GpuInfo[]>([]);
  const [vols, setVols] = useState<StorageVolume[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const saveTimer = useRef<number | null>(null);

  function load() {
    setError("");
    Promise.all([
      api.serverInfo(),
      api.serverGpuList().catch(() => [] as GpuInfo[]),
      api.serverAllVols().catch(() => null),
    ])
      .then(([server, gpus, volData]) => {
        setInfo(server);
        setGpuList(gpus ?? []);
        setVols(volData?.vols ?? []);
      })
      .catch((e) => setError(String(e)));
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, []);

  function update(patch: Partial<ServerInfo>) {
    setInfo((current) => {
      if (!current) return current;
      const next = { ...current, ...patch } as ServerInfo;
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(async () => {
        setSaving(true);
        setError("");
        try {
          await api.serverUpdate(next as unknown as Record<string, unknown>);
          notify("服务器设置已保存");
        } catch (e) {
          setError(String(e));
        } finally {
          setSaving(false);
        }
      }, 600);
      return next;
    });
  }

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

  const languages = Array.from(
    new Set([...(info?.supported_languages ?? []), "zh-CN", "en"]),
  );
  const defaultVolIndex = vols[0]?.index ?? 1;
  const volumes = [...vols].sort((a, b) => a.index - b.index);

  function volumeOptionLabel(volume: StorageVolume) {
    return `存储空间 ${volume.index} · ${formatStorageSize(volume.size - (volume.used ?? 0))} 可用`;
  }

  return (
    <div className="max-w-[900px]">
      <PanelHeader
        title="服务器设置"
        desc="修改后自动保存到飞牛影视服务器"
        extra={
          <div className="flex items-center gap-3">
            {saving && <span className="text-[14px] text-white/40">保存中…</span>}
            <Button onClick={load}>刷新</Button>
          </div>
        }
      />
      {error && (
        <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-2.5 text-[14.5px] text-red-300">{error}</div>
      )}
      {!info ? (
        <div className="h-52 animate-pulse rounded-2xl bg-white/[0.04]" />
      ) : (
        <>
          <SettingsSection title="服务器">
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-5">
              <div className="border-b border-white/[0.05] py-4">
                <div className="mb-2 text-[14px] font-medium text-white/85">服务器名称</div>
                <p className="mb-2 text-[14.5px] leading-5 text-white/45">
                  用于在网络中识别您的影视服务器。
                </p>
                <div className="relative">
                  <input
                    value={info.name ?? ""}
                    maxLength={32}
                    onChange={(e) => update({ name: e.target.value })}
                    className="h-10 w-full rounded-lg bg-white/[0.06] px-3 pr-10 text-[14px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.08] transition focus:ring-sky-400/50"
                  />
                  <svg viewBox="0 0 24 24" className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <path d="M4 20h4L19 9l-4-4L4 16z" />
                    <path d="M13.5 6.5l4 4" />
                  </svg>
                </div>
              </div>

              <div className="py-4">
                <div className="mb-2 text-[14px] font-medium text-white/85">首选语言</div>
                <p className="mb-2 text-[14.5px] leading-5 text-white/45">
                  作为语言相关设置项的默认选项，如字幕语言。可在每个媒体库设置中单独修改。
                </p>
                <select
                  value={info.lan ?? info.default_language ?? "zh-CN"}
                  onChange={(e) => update({ lan: e.target.value })}
                  className={SERVER_SELECT_CLASS}
                >
                  {languages.map((lang) => (
                    <option key={lang} value={lang}>
                      {SERVER_LANG_LABEL[lang] ?? lang}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection title="GPU 加速转码">
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-5">
              <SwitchRow
                title="启用 GPU 加速转码"
                checked={!!info.gpu_acc}
                onChange={(value) => update({ gpu_acc: value ? 1 : 0 })}
              />
              {!!info.gpu_acc && (
                <div className="mb-4 rounded-xl bg-white/[0.03] px-4">
                  <div className="py-3.5">
                    <div className="mb-2 text-[14px] font-medium text-white/75">首选 GPU</div>
                    <select
                      value={String(info.gpu_prefer ?? gpuList[0]?.sequence ?? 1)}
                      onChange={(e) => update({ gpu_prefer: Number(e.target.value) })}
                      className={SERVER_SELECT_CLASS}
                    >
                      {gpuList.length === 0 && <option value="1">未检测到可用 GPU</option>}
                      {gpuList.map((gpu) => (
                        <option key={gpu.sequence} value={gpu.sequence}>
                          GPU {gpu.sequence} {gpu.model}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="border-t border-white/[0.05]">
                    <SwitchRow
                      title="GPU 不支持解码影片格式时，自动切换为 CPU 解码"
                      desc="建议开启，尤其是低配 GPU，否则容易导致转码失败。"
                      checked={!!info.cpu_allow_decoding}
                      onChange={(value) => update({ cpu_allow_decoding: value ? 1 : 0 })}
                    />
                  </div>
                </div>
              )}
            </div>
          </SettingsSection>

          <SettingsSection title="直连播放">
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-5">
              <SwitchRow
                title="网盘优先直连播放"
                desc="播放网盘上文件时优先使用直链在线播放，可明显提升播放速度。"
                checked={!!info.direct_link_enable}
                onChange={(value) => update({ direct_link_enable: value ? 1 : 0 })}
              />
              <div className="border-t border-white/[0.05] py-3.5">
                <div className="text-[14px] font-medium text-white/75">允许直连播放的用户</div>
                <p className="mb-2 mt-1 text-[14.5px] leading-5 text-white/45">
                  包括网盘和 STRM 文件。请避免从多个 IP 频繁播放，以免触发网盘风控。
                </p>
                <select
                  value={String(info.direct_link_allowed_level ?? 0)}
                  onChange={(e) =>
                    update({ direct_link_allowed_level: Number(e.target.value) })
                  }
                  className={SERVER_SELECT_CLASS}
                >
                  <option value="0">仅管理员</option>
                  <option value="1">所有用户</option>
                </select>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection title="存储位置">
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-5">
              <div className="py-4">
                <div className="mb-1.5 text-[14px] font-medium text-white/85">媒体元数据保存位置</div>
                <p className="mb-2 text-[14.5px] leading-5 text-white/45">
                  指定刮削产生的媒体元数据和图像的存储位置。如果更改此设置，您需要手动将旧位置的数据迁移到新位置。
                </p>
                <select
                  value={String(info.meta_dir_vol_index ?? defaultVolIndex)}
                  onChange={(e) => update({ meta_dir_vol_index: Number(e.target.value) })}
                  className={SERVER_SELECT_CLASS}
                >
                  {volumes.length === 0 && (
                    <option value={info.meta_dir_vol_index ?? defaultVolIndex}>
                      {info.meta_dir ?? "默认位置"}
                    </option>
                  )}
                  {volumes.map((volume) => (
                    <option key={`meta-${volume.index}`} value={volume.index}>
                      {volumeOptionLabel(volume)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="border-t border-white/[0.05] py-4">
                <div className="mb-1.5 text-[14px] font-medium text-white/85">播放临时缓存位置</div>
                <p className="mb-2 text-[14.5px] leading-5 text-white/45">
                  指定播放时产生的临时文件的存储位置。所选位置的硬盘性能将影响播放时的流畅性。
                </p>
                <select
                  value={String(info.mediasrv_cache_vol_index ?? defaultVolIndex)}
                  onChange={(e) =>
                    update({ mediasrv_cache_vol_index: Number(e.target.value) })
                  }
                  className={SERVER_SELECT_CLASS}
                >
                  {volumes.length === 0 && (
                    <option value={info.mediasrv_cache_vol_index ?? defaultVolIndex}>
                      {info.mediasrv_cache_dir ?? "默认位置"}
                    </option>
                  )}
                  {volumes.map((volume) => (
                    <option key={`cache-${volume.index}`} value={volume.index}>
                      {volumeOptionLabel(volume)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection title="媒体库">
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-5">
              <SwitchRow
                title="实时监控媒体文件更新"
                checked={!!info.file_monitor}
                onChange={(value) => update({ file_monitor: value ? 1 : 0 })}
              />
              <div className="mb-4 rounded-xl bg-white/[0.03] px-4 py-3 text-[14.5px] leading-5 text-white/45">
                媒体文件有新增或变更时，自动更新媒体库。此功能不会影响硬盘休眠，推荐打开。
              </div>
            </div>
          </SettingsSection>

          <SettingsSection title="系统诊断">
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-5">
              <div className="flex items-center justify-between gap-4 border-b border-white/[0.05] py-4">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-medium text-white/85">重建索引</div>
                  <p className="mt-0.5 text-[14.5px] leading-5 text-white/45">
                    重新创建搜索索引，可修复断电等极端情况引发的搜索异常。
                  </p>
                </div>
                <Button onClick={rebuild} disabled={busy} variant="danger">
                  重建
                </Button>
              </div>
              <div className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-medium text-white/85">扫描全部媒体库</div>
                  <p className="mt-0.5 text-[14.5px] leading-5 text-white/45">
                    立即触发所有媒体库的扫描任务，检查媒体文件的增删变更。
                  </p>
                </div>
                <Button onClick={scanAll} disabled={busy}>
                  扫描
                </Button>
              </div>
            </div>
          </SettingsSection>
        </>
      )}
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
            className={`rounded-full px-2.5 py-1 text-[14.5px] ${
              hasKey
                ? "bg-emerald-500/10 text-emerald-200/80"
                : "bg-white/[0.06] text-white/45"
            }`}
          >
            {hasKey ? "已配置" : "未配置"}
          </span>
        }
      />

      <Card className="max-w-[640px]">
        <div className="space-y-4 px-5 py-5">
          <label className="block">
            <span className="mb-1.5 block text-[14px] text-white/50">API Key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="TMDB v3 API Key 或 v4 Bearer Token"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[14px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/35 focus:ring-sky-400/50"
            />
            <span className="mt-1.5 block text-[14px] leading-5 text-white/40">
              在 themoviedb.org 的「设置 → API」中创建。v3 Key 与 v4 Token 均支持。
            </span>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[14px] text-white/50">HTTP 代理（可选）</span>
            <input
              value={proxy}
              onChange={(e) => setProxy(e.target.value)}
              placeholder="http://127.0.0.1:7890"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[14px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/35 focus:ring-sky-400/50"
            />
            <span className="mt-1.5 block text-[14px] leading-5 text-white/40">
              国内网络访问 TMDB 需要代理；留空则直连。
            </span>
          </label>

          {error && (
            <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[14.5px] text-red-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              onClick={() => save(false)}
              disabled={loading || Boolean(busy)}
              className="rounded-full bg-white px-5 py-2 text-[14px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy === "save" ? "保存中…" : "保存"}
            </button>
            <button
              onClick={() => save(true)}
              disabled={loading || Boolean(busy) || !apiKey.trim()}
              className="rounded-full bg-white/[0.06] px-4 py-2 text-[14px] font-medium text-white/70 ring-1 ring-inset ring-white/[0.06] transition hover:bg-white/[0.12] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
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

      <p className="mt-3 max-w-[640px] text-[14px] leading-5 text-white/35">
        未配置或 TMDB 请求失败时，客户端会自动回退到飞牛服务器提供的背景图与海报。
        首页轮播仅使用背景图/海报，不再使用播放预览截图。
      </p>
    </div>
  );
}

/* ---------- 弹幕 ---------- */

const DANMAKU_PLATFORMS = [
  { value: "", label: "自动（服务端优选）" },
  { value: "bilibili", label: "B站" },
  { value: "tencent", label: "腾讯视频" },
  { value: "qiyi", label: "爱奇艺" },
  { value: "youku", label: "优酷" },
  { value: "migu", label: "芒果TV" },
];

function StyleSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  hint?: string;
}) {
  return (
    <div className="py-3">
      <div className="flex items-center justify-between">
        <span className="text-[14.5px] font-medium text-white/80">{label}</span>
        <span className="text-[13.5px] tabular-nums text-white/45">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-2 w-full accent-sky-500"
      />
      {hint && <p className="mt-1 text-[13px] leading-5 text-white/35">{hint}</p>}
    </div>
  );
}

function DanmakuPreview({
  fontSize,
  opacity,
  outline,
  shadow,
  scrollTime,
  displayArea,
  bold,
}: {
  fontSize: number;
  opacity: number;
  outline: number;
  shadow: number;
  scrollTime: number;
  displayArea: number;
  bold: boolean;
}) {
  const lanes = ["这个画面也太好看了吧", "前方高能预警", "2333333", "名场面来了"];
  return (
    <div className="relative h-[190px] overflow-hidden rounded-xl bg-[#1b1e24] ring-1 ring-inset ring-white/[0.06]">
      <div className="absolute inset-0 bg-gradient-to-br from-slate-500/60 via-slate-700/50 to-slate-900/70" />
      <div className="absolute inset-x-0 top-0" style={{ height: `${displayArea * 100}%` }}>
        {lanes.map((text, index) => (
          <span
            key={text}
            className="absolute left-full whitespace-nowrap text-white"
            style={{
              top: `${6 + index * 20}%`,
              fontSize: `${Math.max(11, fontSize * 0.55)}px`,
              fontWeight: bold ? 700 : 400,
              opacity,
              textShadow:
                outline > 0
                  ? `${outline}px 0 0 #000, -${outline}px 0 0 #000, 0 ${outline}px 0 #000, 0 -${outline}px 0 #000, ${shadow}px ${shadow}px ${shadow}px rgba(0,0,0,0.85)`
                  : `${shadow}px ${shadow}px ${shadow}px rgba(0,0,0,0.85)`,
              animation: `danmaku-move ${scrollTime}s linear infinite`,
              animationDelay: `${-index * 3.2}s`,
            }}
          >
            {text}
          </span>
        ))}
      </div>
      <div className="pointer-events-none absolute bottom-2 left-3 text-[11px] tracking-wide text-white/35">
        预览
      </div>
    </div>
  );
}

function DanmakuPanel({ notify }: { notify: (msg: string) => void }) {
  const [apiServer, setApiServer] = useState("");
  const [platform, setPlatform] = useState("");
  const [fontSize, setFontSize] = useState(25);
  const [opacity, setOpacity] = useState(0.6);
  const [outline, setOutline] = useState(1);
  const [shadow, setShadow] = useState(0);
  const [scrollTime, setScrollTime] = useState(15);
  const [displayArea, setDisplayArea] = useState(0.85);
  const [bold, setBold] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .getDanmakuSettings()
      .then((value) => {
        setApiServer(value.apiServer ?? "");
        setPlatform(value.platform ?? "");
        setFontSize(value.fontSize ?? 25);
        setOpacity(value.opacity ?? 0.6);
        setOutline(value.outline ?? 1);
        setShadow(value.shadow ?? 0);
        setScrollTime(value.scrollTime ?? 15);
        setDisplayArea(value.displayArea ?? 0.85);
        setBold(value.bold ?? true);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);

  async function save() {
    setSaving(true);
    setError("");
    try {
      await api.saveDanmakuSettings({
        apiServer: apiServer.trim(),
        platform,
        fontSize,
        opacity,
        outline,
        shadow,
        scrollTime,
        displayArea,
        bold,
      });
      notify("弹幕设置已保存，下次播放生效");
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PanelHeader title="弹幕" desc="弹幕服务、平台偏好与全局显示样式" />

      <Card className="mb-5 max-w-[760px]">
        <div className="space-y-4 px-5 py-5">
          <label className="block">
            <span className="mb-1.5 block text-[14px] text-white/50">弹幕服务地址</span>
            <input
              value={apiServer}
              onChange={(e) => setApiServer(e.target.value)}
              placeholder="http://<服务器IP>:9321/<TOKEN>"
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[14px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition placeholder:text-white/35 focus:ring-sky-400/50"
            />
            <span className="mt-1.5 block text-[14px] leading-5 text-white/40">
              danmu_api 地址，末尾需带访问 TOKEN；留空则不自动加载弹幕。
            </span>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[14px] text-white/50">优先平台</span>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="h-10 w-full rounded-lg bg-white/[0.05] px-3 text-[14px] text-white/85 outline-none ring-1 ring-inset ring-white/[0.06] transition focus:ring-sky-400/50 [&>option]:bg-[#1b1d23]"
            >
              {DANMAKU_PLATFORMS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <span className="mt-1.5 block text-[14px] leading-5 text-white/40">
              仅影响自动匹配；播放器内点「弹幕平台」按钮或按 Alt+D 可临时切换。
            </span>
          </label>
        </div>
      </Card>

      <Card className="max-w-[760px]">
        <div className="grid gap-6 px-5 py-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[15px] font-semibold text-white/85">全局弹幕样式</span>
              <button
                type="button"
                onClick={() => setBold((value) => !value)}
                className={`rounded-full px-3 py-1 text-[13px] font-medium transition ${
                  bold ? "bg-sky-500/20 text-sky-200" : "bg-white/[0.06] text-white/50"
                }`}
              >
                {bold ? "加粗：开" : "加粗：关"}
              </button>
            </div>
            <p className="mb-2 text-[13px] leading-5 text-white/35">
              应用到所有视频，保存后下次播放生效；播放器内仍可临时调整。
            </p>
            <StyleSlider label="字号" value={fontSize} min={12} max={60} step={1} onChange={setFontSize} />
            <StyleSlider label="透明度" value={opacity} min={0.1} max={1} step={0.05} onChange={setOpacity} />
            <StyleSlider label="描边" value={outline} min={0} max={4} step={0.5} onChange={setOutline} />
            <StyleSlider label="阴影" value={shadow} min={0} max={4} step={1} onChange={setShadow} />
            <StyleSlider
              label="滚动时长"
              value={scrollTime}
              min={5}
              max={30}
              step={1}
              onChange={setScrollTime}
              hint="数值越大，弹幕滚动越慢"
            />
            <StyleSlider
              label="显示范围"
              value={displayArea}
              min={0.3}
              max={1}
              step={0.05}
              onChange={setDisplayArea}
              hint="弹幕占画面的高度比例，避免遮挡字幕"
            />
          </div>

          <div className="lg:sticky lg:top-4 lg:self-start">
            <DanmakuPreview
              fontSize={fontSize}
              opacity={opacity}
              outline={outline}
              shadow={shadow}
              scrollTime={scrollTime}
              displayArea={displayArea}
              bold={bold}
            />
            <p className="mt-2 text-[12.5px] leading-5 text-white/30">
              预览为近似效果，实际渲染与视频分辨率相关。
            </p>
          </div>
        </div>
      </Card>

      {error && (
        <div className="mt-4 max-w-[760px] rounded-lg bg-red-500/10 px-3 py-2 text-[14.5px] text-red-300">
          {error}
        </div>
      )}

      <div className="mt-4 flex items-center gap-2">
        <button
          onClick={save}
          disabled={loading || saving}
          className="rounded-full bg-white px-5 py-2 text-[14px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? "保存中…" : "保存"}
        </button>
        <span className="text-[13px] text-white/35">
          播放时按「剧名 SxxExx」自动匹配；匹配不到可按 Ctrl+D 手动选源，按 J 开关弹幕。
        </span>
      </div>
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

const TASK_CARDS: Record<string, { title: string; desc: string }> = {
  TaskItemScrap: {
    title: "扫描媒体库文件",
    desc: "检查媒体文件的增删与变更，保持媒体库信息最新。",
  },
  TaskSubtitleExtra: {
    title: "提取内置字幕",
    desc: "提取视频中的内置图形字幕，供播放时直接选择。",
  },
};

function taskDuration(task: ScheduleTask) {
  const start = Number(task.last_run_start_time ?? 0);
  const end = Number(task.last_run_end_time ?? 0);
  if (!start || !end || end <= start) return "—";
  const diff = end - start;
  const seconds = diff > 1e9 ? diff / 1000 : diff;
  if (seconds < 60) return "小于 1 分钟";
  return `${Math.round(seconds / 60)} 分钟`;
}

function TasksPanel({ notify }: { notify: (msg: string) => void }) {
  const [schedule, setSchedule] = useState<ScheduleTask[]>([]);
  const [running, setRunning] = useState<ScheduleTask[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    try {
      const [nextSchedule, nextRunning, setting] = await Promise.all([
        api.taskScheduleList(),
        api.taskRunning(),
        api.taskScheduleSetting().catch(() => ({ task_switch: "1" })),
      ]);
      setSchedule(nextSchedule ?? []);
      setRunning(nextRunning ?? []);
      setEnabled(String(setting?.task_switch ?? "1") === "1");
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (!busy) load();
    }, 8000);
    return () => clearInterval(timer);
  }, [busy]);

  async function toggle(next: boolean) {
    setEnabled(next);
    setBusy(true);
    try {
      await api.taskScheduleSet(next ? "1" : "2");
      notify(next ? "定时任务已开启" : "定时任务已关闭");
    } catch (e) {
      setEnabled(!next);
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function scanNow() {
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
    <div className="max-w-[980px]">
      <PanelHeader
        title="任务计划"
        desc="服务器定时任务与执行状态"
        extra={
          <Button onClick={load} disabled={loading}>
            刷新
          </Button>
        }
      />
      {error && (
        <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-2.5 text-[14.5px] text-red-300">{error}</div>
      )}

      <Card className="mb-5 flex items-center justify-between gap-6 px-5 py-4">
        <div className="min-w-0">
          <div className="text-[14.5px] font-semibold text-white/85">定时执行任务</div>
          <p className="mt-1 text-[14.5px] leading-5 text-white/45">
            每天凌晨自动执行任务，以提升日常使用影视的体验。
          </p>
        </div>
        <Toggle checked={enabled} onChange={toggle} disabled={busy} />
      </Card>

      <div className="space-y-3">
        {schedule.map((task) => {
          const info = TASK_CARDS[task.type] ?? {
            title: TASK_NAMES[task.type] ?? task.type,
            desc: "",
          };
          return (
            <Card key={task.name ?? task.type} className="px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-white/60">
                    {task.type === "TaskSubtitleExtra" ? (
                      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7">
                        <rect x="3" y="5" width="18" height="14" rx="2.5" />
                        <path d="M6.5 11h5M6.5 14.5h9M14 11h3.5" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7">
                        <circle cx="11" cy="11" r="6" />
                        <path d="M15.5 15.5L21 21" />
                      </svg>
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-white/85">{info.title}</div>
                    {info.desc && <div className="mt-0.5 text-[14.5px] text-white/45">{info.desc}</div>}
                  </div>
                </div>
                <div className="flex items-center gap-5">
                  <div className="text-right">
                    <div className="text-[14.5px] text-white/55">
                      上次运行 {fmtTime(task.last_run_end_time || task.last_run_start_time)}
                    </div>
                    <div className="mt-0.5 text-[14.5px] text-white/40">耗时 {taskDuration(task)}</div>
                  </div>
                  {task.type === "TaskItemScrap" && (
                    <button
                      onClick={scanNow}
                      disabled={busy}
                      className="rounded-full bg-white/[0.06] px-3.5 py-1.5 text-[14.5px] font-medium text-white/70 transition hover:bg-white/[0.12] hover:text-white disabled:opacity-50"
                    >
                      立即扫描
                    </button>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
        {!loading && schedule.length === 0 && (
          <div className="rounded-2xl border border-white/[0.05] bg-white/[0.02] px-5 py-8 text-center text-[14.5px] text-white/40">
            暂无定时任务
          </div>
        )}
      </div>

      <div className="mb-3 mt-7 flex items-center gap-2 text-[14px] font-medium text-white/65">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        正在运行
        <span className="text-[14.5px] text-white/35">{running.length}</span>
      </div>

      <div className="mb-6">
        {running.length > 0 ? (
          <div className="space-y-2">
            {running.map((task, index) => (
              <Card key={`${task.type}-${index}`} className="px-5 py-3.5">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[14.5px] font-medium text-white/80">
                      {TASK_NAMES[task.type] ?? task.name ?? task.type}
                    </div>
                    <div className="mt-0.5 text-[14.5px] text-white/40">
                      {task.total_count > 0
                        ? `${task.finished_count} / ${task.total_count}`
                        : "处理中…"}
                    </div>
                  </div>
                  <span className="text-[14px] text-emerald-300/80">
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
          <div className="rounded-xl border border-white/[0.05] bg-white/[0.02] px-5 py-4 text-[14.5px] text-white/40">
            当前没有正在运行的任务
          </div>
        )}
      </div>
    </div>
  );
}



