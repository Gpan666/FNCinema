-- fntv_winmax.lua
--
-- Windows 专用：无边框窗口的「最大化」实现。
--
-- 背景：mpv 设了 border=no，窗口是 WS_POPUP。对它执行
-- `set window-maximized yes` / `cycle fullscreen` 都会铺满整个屏幕并盖住任务栏。
-- 这里用 Win32 SetWindowPos 把窗口放到当前显示器的「工作区」，
-- 从而实现真正的窗口最大化（保留任务栏），再次触发则还原到原位置和大小。

local mp = require 'mp'
local msg = require 'mp.msg'

local ffi_ok, ffi = pcall(require, 'ffi')
if not ffi_ok then
    msg.warn('fntv_winmax: LuaJIT ffi 不可用，最大化功能禁用')
    return
end

ffi.cdef[[
typedef struct { int32_t left; int32_t top; int32_t right; int32_t bottom; } FNTV_RECT;
typedef struct {
    uint32_t cbSize;
    FNTV_RECT rcMonitor;
    FNTV_RECT rcWork;
    uint32_t dwFlags;
} FNTV_MONITORINFO;
void *MonitorFromWindow(void *hwnd, uint32_t flags);
int GetMonitorInfoW(void *monitor, FNTV_MONITORINFO *info);
int GetWindowRect(void *hwnd, FNTV_RECT *rect);
int SetWindowPos(void *hwnd, void *insert_after, int x, int y, int cx, int cy, uint32_t flags);
]]

local SWP_NOZORDER = 0x0004
local SWP_NOACTIVATE = 0x0010
local MONITOR_DEFAULTTONEAREST = 0x0002

local maximized = false
local saved = nil

local function get_hwnd()
    local wid = tonumber(mp.get_property_native('window-id'))
    if not wid then return nil end
    return ffi.cast('void*', wid)
end

local function restore(hwnd)
    if not saved then return end
    ffi.C.SetWindowPos(
        hwnd, nil,
        saved.left, saved.top,
        saved.right - saved.left, saved.bottom - saved.top,
        SWP_NOZORDER + SWP_NOACTIVATE
    )
    saved = nil
    maximized = false
end

local function maximize(hwnd)
    local rect = ffi.new('FNTV_RECT')
    if ffi.C.GetWindowRect(hwnd, rect) == 0 then return end
    local monitor = ffi.C.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
    if monitor == nil then return end
    local info = ffi.new('FNTV_MONITORINFO')
    info.cbSize = ffi.sizeof(info)
    if ffi.C.GetMonitorInfoW(monitor, info) == 0 then return end

    saved = {
        left = rect.left,
        top = rect.top,
        right = rect.right,
        bottom = rect.bottom,
    }
    local work = info.rcWork
    ffi.C.SetWindowPos(
        hwnd, nil,
        work.left, work.top,
        work.right - work.left, work.bottom - work.top,
        SWP_NOZORDER + SWP_NOACTIVATE
    )
    maximized = true
end

local function toggle()
    local hwnd = get_hwnd()
    if hwnd == nil then
        msg.warn('fntv_winmax: 拿不到窗口句柄')
        return
    end
    if maximized then
        restore(hwnd)
        return
    end
    -- 全屏状态下先退出全屏，再执行最大化
    if mp.get_property_native('fullscreen') then
        mp.set_property_native('fullscreen', false)
        mp.add_timeout(0.15, function() maximize(hwnd) end)
        return
    end
    maximize(hwnd)
end

mp.register_script_message('toggle', toggle)
