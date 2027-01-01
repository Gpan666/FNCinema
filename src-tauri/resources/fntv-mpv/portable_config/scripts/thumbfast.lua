-- thumbfast.lua
--
-- High-performance on-the-fly thumbnailer
--
-- Built for easy integration in third-party UIs.

--[[
This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/.
]]

local options = {
    -- Socket path (leave empty for auto)
    socket = "",

    -- Thumbnail path (leave empty for auto)
    thumbnail = "",

    -- Maximum thumbnail generation size in pixels (scaled down to fit)
    -- Values are scaled when hidpi is enabled
    max_height = 200,
    max_width = 200,

    -- Scale factor for thumbnail display size (requires mpv 0.38+)
    -- Note that this is lower quality than increasing max_height and max_width
    scale_factor = 1,

    -- Apply tone-mapping, no to disable
    tone_mapping = "auto",

    -- Overlay id
    overlay_id = 42,

    -- Spawn thumbnailer on file load for faster initial thumbnails
    spawn_first = false,

    -- Close thumbnailer process after an inactivity period in seconds, 0 to disable
    quit_after_inactivity = 0,

    -- Enable on network playback
    network = false,

    -- Enable on audio playback
    audio = false,

    -- Enable hardware decoding
    hwdec = false,

    -- Windows only: use native Windows API to write to pipe (requires LuaJIT)
    direct_io = false,

    -- Custom path to the mpv executable
    mpv_path = "mpv",

    -- After the cursor rests on one position, refine the keyframe preview to the exact frame
    exact_seek = true,

    -- Optional: use fnOS server-side /play/preview endpoint instead of local mpv thumbnail process.
    -- Disabled by default because on many NAS devices server-side 4K frame extraction is slower
    -- than local mpv seeking (~1-2s vs ~0.1-0.8s).
    web_preview = false,

    -- Print seek lifecycle to mpv log ("all=v" / "thumbfast=debug") for troubleshooting
    debug = false
}

mp.utils = require "mp.utils"
mp.options = require "mp.options"
mp.options.read_options(options, "thumbfast")

local properties = {}
local pre_0_30_0 = mp.command_native_async == nil
local pre_0_33_0 = true
local support_media_control = mp.get_property_native("media-controls") ~= nil

function subprocess(args, async, callback)
    callback = callback or function() end

    if not pre_0_30_0 then
        -- FIXME: figure out which exact env var needs to be stripped. (PR: #144, Issue: #106 and #139)
        local env = os_name == "darwin" and "PATH="..os.getenv("PATH") or nil
        if async then
            return mp.command_native_async({name = "subprocess", playback_only = true, args = args, env = env}, callback)
        else
            return mp.command_native({name = "subprocess", playback_only = false, capture_stdout = true, args = args, env = env})
        end
    else
        if async then
            return mp.utils.subprocess_detached({args = args}, callback)
        else
            return mp.utils.subprocess({args = args})
        end
    end
end

local winapi = {}
if options.direct_io then
    local ffi_loaded, ffi = pcall(require, "ffi")
    if ffi_loaded then
        winapi = {
            ffi = ffi,
            C = ffi.C,
            bit = require("bit"),
            socket_wc = "",

            -- WinAPI constants
            CP_UTF8 = 65001,
            GENERIC_WRITE = 0x40000000,
            OPEN_EXISTING = 3,
            FILE_FLAG_WRITE_THROUGH = 0x80000000,
            FILE_FLAG_NO_BUFFERING = 0x20000000,
            PIPE_NOWAIT = ffi.new("unsigned long[1]", 0x00000001),

            INVALID_HANDLE_VALUE = ffi.cast("void*", -1),

            -- don't care about how many bytes WriteFile wrote, so allocate something to store the result once
            _lpNumberOfBytesWritten = ffi.new("unsigned long[1]"),
        }
        -- cache flags used in run() to avoid bor() call
        winapi._createfile_pipe_flags = winapi.bit.bor(winapi.FILE_FLAG_WRITE_THROUGH, winapi.FILE_FLAG_NO_BUFFERING)

        ffi.cdef[[
            void* __stdcall CreateFileW(const wchar_t *lpFileName, unsigned long dwDesiredAccess, unsigned long dwShareMode, void *lpSecurityAttributes, unsigned long dwCreationDisposition, unsigned long dwFlagsAndAttributes, void *hTemplateFile);
            bool __stdcall WriteFile(void *hFile, const void *lpBuffer, unsigned long nNumberOfBytesToWrite, unsigned long *lpNumberOfBytesWritten, void *lpOverlapped);
            bool __stdcall CloseHandle(void *hObject);
            bool __stdcall SetNamedPipeHandleState(void *hNamedPipe, unsigned long *lpMode, unsigned long *lpMaxCollectionCount, unsigned long *lpCollectDataTimeout);
            int __stdcall MultiByteToWideChar(unsigned int CodePage, unsigned long dwFlags, const char *lpMultiByteStr, int cbMultiByte, wchar_t *lpWideCharStr, int cchWideChar);
        ]]

        winapi.MultiByteToWideChar = function(MultiByteStr)
            if MultiByteStr then
                local utf16_len = winapi.C.MultiByteToWideChar(winapi.CP_UTF8, 0, MultiByteStr, -1, nil, 0)
                if utf16_len > 0 then
                    local utf16_str = winapi.ffi.new("wchar_t[?]", utf16_len)
                    if winapi.C.MultiByteToWideChar(winapi.CP_UTF8, 0, MultiByteStr, -1, utf16_str, utf16_len) > 0 then
                        return utf16_str
                    end
                end
            end
            return ""
        end

    else
        options.direct_io = false
    end
end

local file
local file_bytes = 0
local spawned = false
local disabled = false
local force_disabled = false
local spawn_waiting = false
local spawn_working = false
local script_written = false

local dirty = false

local x, y
local last_x, last_y

local last_seek_time
-- 缩略图 seek 调度：
--   mpv 的播放时间/系统时间在暂停时会停住，不能拿它做节流；
--   这里用周期性定时器的 tick 计数（每 tick 25ms，与播放状态无关）。
local pump_tick = 0
local last_request_tick = -1000
local last_requested_target = nil
local last_completed_target = nil
local last_completed_mode = nil  -- "keyframes" | "exact"
-- 同一时间只允许一个 seek 在途。慢速网络/4K 原盘流单次关键帧 seek 可能
-- 需要数秒，如果在途时又不断重发，async seek 会反复取消上一次请求，
-- 結果一帧都出不来。因此必须等在途帧回来后再追最新位置。
local inflight_target = nil
local inflight_mode = nil
local inflight_start_tick = 0
-- 实测关键帧 seek 延迟（tick 数的指数平滑），用来判断是否需要精确校正。
local latency_ticks = nil
local target_stable_tick = 0
local last_exact_target = nil
-- 预墨启动是否已经完成（修复 16:9 源尺寸未变化时 spawn_first 不触发）。
local initialised = false
-- clear() 之后丢弃上一轮悬停遗留的未读输出帧，避免再次悬停时先闪一下旧位置画面。
local discard_stale = false
-- 服务端实时预览（fnOS /v/api/v1/play/preview）状态：
--   nil = 未确认，首次请求时尝试；true = 可用；false = 不可用，回退本地 mpv 子进程。
local web_mode = options.web_preview and nil or false
local web_inflight = false
local web_seq = 0
local web_last_bucket = nil
local web_failures = 0
local web_next_try_tick = 0
-- 连续移动时的最小 seek 间隔：3 tick ≈ 75ms（约 13 帧/秒）。
local SEEK_MIN_TICKS = 2
-- 悬停停住后多久追加一次精确 seek 校正（12 tick ≈ 300ms）。
-- 只在关键帧帧已经显示、且源响应足够快时才做，慢源不冒险占用子进程。
local EXACT_REFINE_TICKS = 20
local EXACT_MAX_LATENCY_TICKS = 10  -- 仅本地快速源做精确校正；网络/原盘慢源只做关键帧预览
-- 请求超过该时长仍无帧时兜底重发（12s）。
local SEEK_STALL_TICKS = 480
-- 缓存帧与当前悬停位置相差超过该秒数时不展示（避免把 0 秒黑场预热帧
-- 当成任意位置的预览画出来）；真实目标帧到达后会直接绘制。
local CACHE_DRAW_DISTANCE = 15
-- 后台预取：播放位置离缓存帧超过该秒数时，空闲时自动刷新到当前位置附近。
local PREFETCH_DISTANCE = 15

local effective_w, effective_h = options.max_width, options.max_height
local real_w, real_h
local last_real_w, last_real_h

local script_name

local show_thumbnail = false

local filters_reset = {["lavfi-crop"]=true, ["crop"]=true}
local filters_runtime = {["hflip"]=true, ["vflip"]=true}
local filters_all = {["hflip"]=true, ["vflip"]=true, ["lavfi-crop"]=true, ["crop"]=true}

local tone_mappings = {["none"]=true, ["clip"]=true, ["linear"]=true, ["gamma"]=true, ["reinhard"]=true, ["hable"]=true, ["mobius"]=true}
local last_tone_mapping

local last_full_vf = ""

local last_rotate = 0

local par = ""
local last_par = ""

local last_crop = nil

local last_has_vid = 0
local has_vid = 0

local file_timer
local file_check_period = 1/120

local client_script = [=[
#!/usr/bin/env bash
MPV_IPC_FD=0; MPV_IPC_PATH="%s"
trap "kill 0" EXIT
while [[ $# -ne 0 ]]; do case $1 in --mpv-ipc-fd=*) MPV_IPC_FD=${1/--mpv-ipc-fd=/} ;; esac; shift; done
if echo "print-text thumbfast" >&"$MPV_IPC_FD"; then echo -n > "$MPV_IPC_PATH"; tail -f "$MPV_IPC_PATH" >&"$MPV_IPC_FD" & while read -r -u "$MPV_IPC_FD" 2>/dev/null; do :; done; fi
]=]

local function get_os()
    local raw_os_name = ""

    if jit and jit.os and jit.arch then
        raw_os_name = jit.os
    else
        if package.config:sub(1,1) == "\\" then
            -- Windows
            local env_OS = os.getenv("OS")
            if env_OS then
                raw_os_name = env_OS
            end
        else
            raw_os_name = subprocess({"uname", "-s"}).stdout
        end
    end

    raw_os_name = (raw_os_name):lower()

    local os_patterns = {
        ["windows"] = "windows",
        ["linux"]   = "linux",

        ["osx"]     = "darwin",
        ["mac"]     = "darwin",
        ["darwin"]  = "darwin",

        ["^mingw"]  = "windows",
        ["^cygwin"] = "windows",

        ["bsd$"]    = "darwin",
        ["sunos"]   = "darwin"
    }

    -- Default to linux
    local str_os_name = "linux"

    for pattern, name in pairs(os_patterns) do
        if raw_os_name:match(pattern) then
            str_os_name = name
            break
        end
    end

    return str_os_name
end

local os_name = mp.get_property("platform") or get_os()

local path_separator = os_name == "windows" and "\\" or "/"

if options.socket == "" then
    if os_name == "windows" then
        options.socket = "thumbfast"
    else
        options.socket = "/tmp/thumbfast"
    end
end

if options.thumbnail == "" then
    if os_name == "windows" then
        options.thumbnail = os.getenv("TEMP").."\\thumbfast.out"
    else
        options.thumbnail = "/tmp/thumbfast.out"
    end
end

local unique = mp.utils.getpid()

options.socket = options.socket .. unique
options.thumbnail = options.thumbnail .. unique

if options.direct_io then
    if os_name == "windows" then
        winapi.socket_wc = winapi.MultiByteToWideChar("\\\\.\\pipe\\" .. options.socket)
    end

    if winapi.socket_wc == "" then
        options.direct_io = false
    end
end

options.scale_factor = math.floor(options.scale_factor)

local mpv_path = options.mpv_path
local frontend_path

if mpv_path == "mpv" and os_name == "windows" then
    frontend_path = mp.get_property_native("user-data/frontend/process-path")
    mpv_path = frontend_path or mpv_path
end

if mpv_path == "mpv" and os_name == "darwin" and unique then
    -- TODO: look into ~~osxbundle/
    mpv_path = string.gsub(subprocess({"ps", "-o", "comm=", "-p", tostring(unique)}).stdout, "[\n\r]", "")
    if mpv_path ~= "mpv" then
        mpv_path = string.gsub(mpv_path, "/mpv%-bundle$", "/mpv")
        local mpv_bin = mp.utils.file_info("/usr/local/mpv")
        if mpv_bin and mpv_bin.is_file then
            mpv_path = "/usr/local/mpv"
        else
            local mpv_app = mp.utils.file_info("/Applications/mpv.app/Contents/MacOS/mpv")
            if mpv_app and mpv_app.is_file then
                mp.msg.warn("symlink mpv to fix Dock icons: `sudo ln -s /Applications/mpv.app/Contents/MacOS/mpv /usr/local/mpv`")
            else
                mp.msg.warn("drag to your Applications folder and symlink mpv to fix Dock icons: `sudo ln -s /Applications/mpv.app/Contents/MacOS/mpv /usr/local/mpv`")
            end
        end
    end
end

local function vo_tone_mapping()
    local passes = mp.get_property_native("vo-passes")
    if passes and passes["fresh"] then
        for k, v in pairs(passes["fresh"]) do
            for k2, v2 in pairs(v) do
                if k2 == "desc" and v2 then
                    local tone_mapping = string.match(v2, "([0-9a-z.-]+) tone map")
                    if tone_mapping then
                        return tone_mapping
                    end
                end
            end
        end
    end
end

local function vf_string(filters, full)
    local vf = ""
    local vf_table = properties["vf"]

    if (properties["video-crop"] or "") ~= "" then
        vf = "lavfi-crop="..string.gsub(properties["video-crop"], "(%d*)x?(%d*)%+(%d+)%+(%d+)", "w=%1:h=%2:x=%3:y=%4")..","
        local width = properties["video-out-params"] and properties["video-out-params"]["dw"]
        local height = properties["video-out-params"] and properties["video-out-params"]["dh"]
        if width and height then
            vf = string.gsub(vf, "w=:h=:", "w="..width..":h="..height..":")
        end
    end

    if vf_table and #vf_table > 0 then
        for i = #vf_table, 1, -1 do
            if filters[vf_table[i].name] then
                local args = ""
                for key, value in pairs(vf_table[i].params) do
                    if args ~= "" then
                        args = args .. ":"
                    end
                    args = args .. key .. "=" .. value
                end
                vf = vf .. vf_table[i].name .. "=" .. args .. ","
            end
        end
    end

    -- 先缩到缩略图尺寸再做 HDR 色调映射：
    -- 以前把 zscale/tonemap 放在 4K 全分辨率上执行，4K HDR 每出一帧要多花
    -- 数百毫秒到数秒 CPU 时间。现在只在小图上做，出帧速度接近 SDR 源。
    if full then
        vf = vf.."scale=w="..effective_w..":h="..effective_h..par..",pad=w="..effective_w..":h="..effective_h..":x=-1:y=-1,"
    end

    if (full and options.tone_mapping ~= "no") or options.tone_mapping == "auto" then
        if properties["video-params"] and properties["video-params"]["primaries"] == "bt.2020" then
            local tone_mapping = options.tone_mapping
            if tone_mapping == "auto" then
                tone_mapping = last_tone_mapping or properties["tone-mapping"]
                if tone_mapping == "auto" and properties["current-vo"] == "gpu-next" then
                    tone_mapping = vo_tone_mapping()
                end
            end
            if not tone_mappings[tone_mapping] then
                tone_mapping = "hable"
            end
            last_tone_mapping = tone_mapping
            vf = vf .. "zscale=transfer=linear,format=gbrpf32le,tonemap="..tone_mapping..",zscale=transfer=bt709,"
        end
    end

    if full then
        vf = vf.."format=bgra"
    end

    return vf
end

local function calc_dimensions()
    local width = properties["video-out-params"] and properties["video-out-params"]["dw"]
    local height = properties["video-out-params"] and properties["video-out-params"]["dh"]
    if not width or not height then return end

    local scale = properties["display-hidpi-scale"] or 1

    if width / height > options.max_width / options.max_height then
        effective_w = math.floor(options.max_width * scale + 0.5)
        effective_h = math.floor(height / width * effective_w + 0.5)
    else
        effective_h = math.floor(options.max_height * scale + 0.5)
        effective_w = math.floor(width / height * effective_h + 0.5)
    end

    local v_par = properties["video-out-params"] and properties["video-out-params"]["par"] or 1
    if v_par == 1 then
        par = ":force_original_aspect_ratio=decrease"
    else
        par = ""
    end
end

local info_timer = nil

local function info(w, h)
    local rotate = properties["video-params"] and properties["video-params"]["rotate"]
    local image = properties["current-tracks/video"] and properties["current-tracks/video"]["image"]
    local albumart = image and properties["current-tracks/video"]["albumart"]

    local path = properties["path"]
    local is_pipe = path == "-" or path == "/dev/stdin" or
        (path ~= nil and (path:find("^fd://") or path:find("^fdclose://")) ~= nil)

    disabled = (w or 0) == 0 or (h or 0) == 0 or
        has_vid == 0 or
        is_pipe or
        (properties["demuxer-via-network"] and not options.network) or
        (albumart and not options.audio) or
        (image and not albumart) or
        force_disabled

    if info_timer then
        info_timer:kill()
        info_timer = nil
    elseif has_vid == 0 or (rotate == nil and not disabled) then
        info_timer = mp.add_timeout(0.05, function() info(w, h) end)
    end

    local json, err = mp.utils.format_json({width=w * options.scale_factor, height=h * options.scale_factor, scale_factor=options.scale_factor, disabled=disabled, available=true, socket=options.socket, thumbnail=options.thumbnail, overlay_id=options.overlay_id})
    if pre_0_30_0 then
        mp.command_native({"script-message", "thumbfast-info", json})
    else
        mp.command_native_async({"script-message", "thumbfast-info", json}, function() end)
    end
end

local function remove_thumbnail_files()
    if file then
        file:close()
        file = nil
        file_bytes = 0
    end
    os.remove(options.thumbnail)
    os.remove(options.thumbnail..".tmp")
    os.remove(options.thumbnail..".bgra")
    os.remove(options.thumbnail..".web")
end

local activity_timer

local function spawn(time)
    if disabled then return end

    local path = properties["path"]
    if path == nil then return end

    if options.quit_after_inactivity > 0 then
        if show_thumbnail or activity_timer:is_enabled() then
            activity_timer:kill()
        end
        activity_timer:resume()
    end

    local open_filename = properties["stream-open-filename"]
    local ytdl = open_filename and properties["demuxer-via-network"] and path ~= open_filename
    if ytdl then
        path = open_filename
    end

    -- 不在每次拉起子进程时删除上一张缩略图：子进程因空闲退出后再次悬停时，
    -- 先显示上一张（同一文件内）已有画面，避免预览框空白等待新帧。
    -- 真正的文件切换会在 file_load() 里清理，防止显示上一集的画面。
    -- 但旧的 IPC 管道必须关闭，避免往已退出的子进程写命令。
    if file then
        file:close()
        file = nil
        file_bytes = 0
    end

    local vid = properties["vid"]
    has_vid = vid or 0

    local args = {
        mpv_path, "--no-config", "--msg-level=all=no", "--idle", "--pause", "--keep-open=always", "--really-quiet", "--no-terminal",
        "--load-scripts=no", "--osc=no", "--ytdl=no", "--load-stats-overlay=no", "--load-osd-console=no", "--load-auto-profiles=no",
        "--edition="..(properties["edition"] or "auto"), "--vid="..(vid or "auto"), "--no-sub", "--no-audio",
        -- 全程只做关键帧 seek（预览不需要逐帧精确）：
        -- 4K 网络源上精确 seek 单次要数秒，而关键帧已足够表达时间点画面。
        "--start="..time, "--hr-seek=no",
        -- 原盘/4K 网络流的关键帧 seek 性能优化：缓存不能太小。
        -- 之前 256KiB 会导致 MPEG-TS 每次 seek 反复二次寻址，单次 2.8～3s；
        -- 4MiB + 2s 流缓存实测降到 0.6～0.8s，而且内存占用很低。
        "--ytdl-format=worst", "--cache=yes", "--cache-secs=2",
        "--demuxer-readahead-secs=0", "--demuxer-max-bytes=4MiB",
        "--vd-lavc-skiploopfilter=all", "--vd-lavc-software-fallback=1", "--vd-lavc-fast", "--hwdec="..(options.hwdec and "auto-copy" or "no"),
        "--vf="..vf_string(filters_all, true),
        "--sws-scaler=fast-bilinear",
        "--video-rotate="..last_rotate,
        "--ovc=rawvideo", "--of=image2", "--ofopts=update=1", "--o="..options.thumbnail
    }

    if not pre_0_30_0 then
        table.insert(args, "--sws-allow-zimg=no")
    end

    if support_media_control then
        table.insert(args, "--media-controls=no")
    end

    if os_name == "darwin" and properties["macos-app-activation-policy"] then
        table.insert(args, "--macos-app-activation-policy=accessory")
    end

    if os_name == "windows" or pre_0_33_0 then
        table.insert(args, "--input-ipc-server="..options.socket)
    elseif not script_written then
        local client_script_path = options.socket..".run"
        local script = io.open(client_script_path, "w+")
        if script == nil then
            mp.msg.error("client script write failed")
            return
        else
            script_written = true
            script:write(string.format(client_script, options.socket))
            script:close()
            subprocess({"chmod", "+x", client_script_path}, true)
            table.insert(args, "--scripts="..client_script_path)
        end
    else
        local client_script_path = options.socket..".run"
        table.insert(args, "--scripts="..client_script_path)
    end

    table.insert(args, "--")
    table.insert(args, path)

    spawned = true
    spawn_waiting = true
    -- 子进程以 --start=<time> 打开，首帧就是该位置（关键帧）画面。
    -- 把这次启动当作一次在途请求，帧回来前不叠发新的 seek。
    if type(time) ~= "number" then time = tonumber(time) or 0 end
    last_requested_target = time
    last_completed_target = nil
    last_completed_mode = nil
    inflight_target = time
    inflight_mode = "keyframes"
    inflight_start_tick = pump_tick
    last_request_tick = pump_tick
    target_stable_tick = pump_tick
    last_exact_target = nil

    subprocess(args, true,
        function(success, result)
            if spawn_waiting and (success == false or (result.status ~= 0 and result.status ~= -2)) then
                spawned = false
                spawn_waiting = false
                options.tone_mapping = "no"
                mp.msg.error("mpv subprocess create failed")
                if not spawn_working then -- notify users of required configuration
                    if options.mpv_path == "mpv" then
                        if properties["current-vo"] == "libmpv" then
                            if options.mpv_path == mpv_path then -- attempt to locate ImPlay
                                mpv_path = "ImPlay"
                                spawn(time)
                            else -- ImPlay not in path
                                if os_name ~= "darwin" then
                                    force_disabled = true
                                    info(real_w or effective_w, real_h or effective_h)
                                end
                                mp.commandv("show-text", "thumbfast: ERROR! cannot create mpv subprocess", 5000)
                                mp.commandv("script-message-to", "implay", "show-message", "thumbfast initial setup", "Set mpv_path=PATH_TO_ImPlay in thumbfast config:\n" .. string.gsub(mp.command_native({"expand-path", "~~/script-opts/thumbfast.conf"}), "[/\\]", path_separator).."\nand restart ImPlay")
                            end
                        else
                            mp.commandv("show-text", "thumbfast: ERROR! cannot create mpv subprocess", 5000)
                            if os_name == "windows" and frontend_path == nil then
                                mp.commandv("script-message-to", "mpvnet", "show-text", "thumbfast: ERROR! install standalone mpv, see README", 5000, 20)
                                mp.commandv("script-message", "mpv.net", "show-text", "thumbfast: ERROR! install standalone mpv, see README", 5000, 20)
                            end
                        end
                    else
                        mp.commandv("show-text", "thumbfast: ERROR! cannot create mpv subprocess", 5000)
                        -- found ImPlay but not defined in config
                        mp.commandv("script-message-to", "implay", "show-message", "thumbfast", "Set mpv_path=PATH_TO_ImPlay in thumbfast config:\n" .. string.gsub(mp.command_native({"expand-path", "~~/script-opts/thumbfast.conf"}), "[/\\]", path_separator).."\nand restart ImPlay")
                    end
                end
            elseif success == true and (result.status == 0 or result.status == -2) then
                if not spawn_working and properties["current-vo"] == "libmpv" and options.mpv_path ~= mpv_path then
                    mp.commandv("script-message-to", "implay", "show-message", "thumbfast initial setup", "Set mpv_path=ImPlay in thumbfast config:\n" .. string.gsub(mp.command_native({"expand-path", "~~/script-opts/thumbfast.conf"}), "[/\\]", path_separator).."\nand restart ImPlay")
                end
                spawn_working = true
                spawn_waiting = false
            end
        end
    )
end

local function run(command)
    if not spawned then return false end

    if options.direct_io then
        local hPipe = winapi.C.CreateFileW(winapi.socket_wc, winapi.GENERIC_WRITE, 0, nil, winapi.OPEN_EXISTING, winapi._createfile_pipe_flags, nil)
        if hPipe ~= winapi.INVALID_HANDLE_VALUE then
            local buf = command .. "\n"
            winapi.C.SetNamedPipeHandleState(hPipe, winapi.PIPE_NOWAIT, nil, nil)
            local written = winapi.C.WriteFile(hPipe, buf, #buf + 1, winapi._lpNumberOfBytesWritten, nil)
            winapi.C.CloseHandle(hPipe)
            return written and true or false
        end

        return false
    end

    local command_n = command.."\n"

    if os_name == "windows" then
        if file and file_bytes + #command_n >= 4096 then
            file:close()
            file = nil
            file_bytes = 0
        end
        if not file then
            file = io.open("\\\\.\\pipe\\"..options.socket, "r+b")
        end
    elseif pre_0_33_0 then
        subprocess({"/usr/bin/env", "sh", "-c", "echo '" .. command .. "' | socat - " .. options.socket})
        return true
    elseif not file then
        file = io.open(options.socket, "r+")
    end
    if file then
        file_bytes = file:seek("end")
        file:write(command_n)
        file:flush()
        return true
    end
    return false
end

local function draw(w, h, script)
    if not w or not show_thumbnail then return end
    -- 0 秒预墨帧可能正好是片头黑场，在对位置悬停时不用它当占位；
    -- 其余已完成的真实影片帧在等待新目标帧期间可以跟随鼠标移动。
    if last_completed_target ~= nil and last_completed_target <= 0.5
        and (last_seek_time or 0) > 5 then
        return
    end
    if x ~= nil then
        local scale_w, scale_h = options.scale_factor ~= 1 and (w * options.scale_factor) or nil, options.scale_factor ~= 1 and (h * options.scale_factor) or nil
        if pre_0_30_0 then
            mp.command_native({"overlay-add", options.overlay_id, x, y, options.thumbnail..".bgra", 0, "bgra", w, h, (4*w), scale_w, scale_h})
        else
            mp.command_native_async({"overlay-add", options.overlay_id, x, y, options.thumbnail..".bgra", 0, "bgra", w, h, (4*w), scale_w, scale_h}, function() end)
        end
    elseif script then
        local json, err = mp.utils.format_json({width=w, height=h, scale_factor=options.scale_factor, x=x, y=y, socket=options.socket, thumbnail=options.thumbnail, overlay_id=options.overlay_id})
        mp.commandv("script-message-to", script, "thumbfast-render", json)
    end
end

-- 鼠标移动时最多 30fps 重绘 overlay：overlay-add 每次都会重新读取
-- 320x180 的 .bgra 并上传纹理，按 60fps 跟随会造成明显卡顿/闪烁。
local draw_timer = mp.add_timeout(1/30, function()
    if show_thumbnail and real_w then
        draw(real_w, real_h, script_name)
    end
end)
draw_timer:kill()

local function real_res(req_w, req_h, filesize)
    local count = filesize / 4
    local diff = (req_w * req_h) - count

    if (properties["video-params"] and properties["video-params"]["rotate"] or 0) % 180 == 90 then
        req_w, req_h = req_h, req_w
    end

    if diff == 0 then
        return req_w, req_h
    else
        local threshold = 5 -- throw out results that change too much
        local long_side, short_side = req_w, req_h
        if req_h > req_w then
            long_side, short_side = req_h, req_w
        end
        for a = short_side, short_side - threshold, -1 do
            if count % a == 0 then
                local b = count / a
                if long_side - b < threshold then
                    if req_h < req_w then return b, a else return a, b end
                end
            end
        end
        return nil
    end
end

local function move_file(from, to)
    if os_name == "windows" then
        os.remove(to)
    end
    -- move the file because it can get overwritten while overlay-add is reading it, and crash the player
    os.rename(from, to)
end

-- 解析代理播放 URL（.../api/v1/playvideo/<guid>?session=...&sourceIndex=...）。
local function proxy_preview_parts()
    local p = mp.get_property("path") or properties["path"] or ""
    local base, guid, session = p:match("^(https?://[^/]+)/api/v1/playvideo/([^%?]+)%?session=([^&]+)")
    if not base then return nil end
    local src = p:match("[&%?]sourceIndex=(%d+)") or "0"
    return base, guid, session, src
end

local function web_preview_failed(reason)
    web_inflight = false
    web_failures = web_failures + 1
    dbg("web preview failed %d: %s", web_failures, tostring(reason))
    if web_failures >= 2 then
        if web_mode ~= false then
            web_mode = false
            mp.msg.warn("服务端预览接口不可用，回退本地缩略图进程")
            -- 回退：预热本地缩略图子进程
            if not spawned and not disabled then
                spawn(0)
                if file_timer and not file_timer:is_enabled() then file_timer:resume() end
            end
        end
    else
        web_next_try_tick = pump_tick + 8
    end
end

-- 向本地代理请求服务端实时预览帧（WebP 已在代理侧解码为 320x180 BGRA）。
-- 返回 true 表示请求已发出；结果通过异步回调写入缓存并绘制。
local function start_web_preview(target)
    if web_mode == false or web_inflight then return false end
    local base, guid, session, src = proxy_preview_parts()
    if not base then
        web_mode = false
        return false
    end
    -- 与官方 fnOS 前端一致：按 4 秒桶请求，缓存命中率高且足够精细。
    local bucket = math.floor((tonumber(target) or 0) / 4) * 4
    local url = string.format("%s/api/v1/preview/%s?session=%s&timestamp=%d&w=320&sourceIndex=%s",
        base, guid, session, bucket, src)
    local tmp = options.thumbnail .. ".web"
    web_seq = web_seq + 1
    local seq = web_seq
    web_inflight = true
    web_mode = true
    mp.command_native_async({
        name = "subprocess",
        args = {"curl", "-fsS", "--connect-timeout", "3", "--max-time", "25", "-o", tmp, url},
        playback_only = false,
        capture_stdout = true,
        capture_stderr = true,
    }, function(success, result)
        if seq ~= web_seq then return end
        if not success or (result and result.status and result.status ~= 0) then
            local err = "curl failed"
            if result and result.stderr then err = err .. ": " .. tostring(result.stderr) end
            web_preview_failed(err)
            return
        end
        local finfo = mp.utils.file_info(tmp)
        if not finfo or finfo.size ~= 320 * 180 * 4 then
            web_preview_failed("invalid frame size")
            return
        end
        web_inflight = false
        web_failures = 0
        web_mode = true
        web_last_bucket = bucket
        last_requested_target = target
        last_completed_target = (bucket == 0 and target > 5) and 0.6 or bucket
        last_completed_mode = "web"
        discard_stale = false
        move_file(tmp, options.thumbnail .. ".bgra")
        real_w, real_h = 320, 180
        if last_real_w ~= 320 or last_real_h ~= 180 then
            last_real_w, last_real_h = 320, 180
            info(320, 180)
        end
        dbg("web preview accepted target=%.3f bucket=%.0f", target, bucket)
        if show_thumbnail then
            draw(real_w, real_h, script_name)
        end
    end)
    return true
end

-- 每次 uosc 悬停移动都会调用 thumb() 更新 last_seek_time。
-- 旧实现把 seek 放在“80ms 防抖”里：鼠标持续移动时计时器不断被重置，
-- 全程不会发出请求，停手后才发精确 seek，4K/网络源又要数秒才出帧，
-- 于是表现为预览一直停在旧画面。
--
-- 新调度：
--   1) 鼠标移动中按固定节拍（约 13 次/秒）向子进程发 absolute+keyframes，
--      mpv 的 async seek 会取消上一次未完成的 seek，始终追最新位置；
--      关键帧 seek 只需解一帧，远程 4K 也能连续刷新。
--   2) 鼠标在同一位置停住约 300ms 后，再追加一次 absolute+exact 校正，
--      在不牺牲跟手速度的前提下把画面精确到悬停时间点。
local function dbg(fmt, ...)
    if options.debug then
        mp.msg.info(string.format(fmt, ...))
    end
end

local function send_seek(target, mode)
    if not target or not spawned then return false end
    if inflight_target ~= nil then return false end
    local flag = mode == "exact" and "absolute+exact" or "absolute+keyframes"
    local ok = run(string.format("async seek %.3f %s", target, flag))
    if ok then
        inflight_target = target
        inflight_mode = mode
        inflight_start_tick = pump_tick
        last_requested_target = target
        last_request_tick = pump_tick
        if mode == "keyframes" then
            target_stable_tick = pump_tick
            last_exact_target = nil
        end
    end
    dbg("send_seek %.3f %s ok=%s", target, mode, tostring(ok))
    return ok
end

local function pump_seek()
    if disabled or not show_thumbnail or last_seek_time == nil then return end

    -- 优先走 fnOS 服务端实时预览（鼠标移动中可连续请求，毫秒级出新帧）。
    if web_mode ~= false and proxy_preview_parts() then
        if web_inflight then return end
        if pump_tick < web_next_try_tick then return end
        local target = last_seek_time
        local bucket = math.floor(target / 4) * 4
        if web_last_bucket == bucket and last_completed_target ~= nil then
            -- 同一 4 秒桶内容不变，仅位置由 draw_timer 跟随
            return
        end
        if start_web_preview(target) then return end
    elseif web_mode == nil and proxy_preview_parts() then
        return
    end

    if not spawned then
        -- 从 0 秒拉起最快（原盘大文件直接 --start=目标时间可能要数秒到一分钟）；
        -- 预墨帧回来后再 seek 到悬停位置。
        spawn(0)
        if not file_timer:is_enabled() then file_timer:resume() end
        return
    end

    local target = last_seek_time

    -- 精确校正只是锦上添花：用户又移动了就直接取消它，改追最新关键帧。
    if inflight_target ~= nil and inflight_mode == "exact" and target ~= inflight_target then
        inflight_target = nil
        inflight_mode = nil
        last_request_tick = -1000
        if send_seek(target, "keyframes") then
            dbg("cancel exact -> target %.3f (tick %d)", target, pump_tick)
        end
        return
    end

    -- 超时兜底：很久都没有出帧（管道异常/源无响应）才重发最新位置。
    if inflight_target ~= nil and pump_tick - inflight_start_tick >= SEEK_STALL_TICKS then
        dbg("seek stalled target=%.3f mode=%s age=%d", inflight_target, tostring(inflight_mode), pump_tick - inflight_start_tick)
        inflight_target = nil
        inflight_mode = nil
        last_request_tick = -1000
        if send_seek(target, "keyframes") then
            dbg("retry target %.3f (tick %d)", target, pump_tick)
        end
        return
    end

    -- 有请求在途：必须等它完成，不能打断（慢源上打断等于永远不出帧）。
    if inflight_target ~= nil then return end

    if target ~= last_requested_target then
        -- 目标变化：按节拍追最新位置。
        if pump_tick - last_request_tick >= SEEK_MIN_TICKS then
            if send_seek(target, "keyframes") then
                dbg("target %.3f (tick %d)", target, pump_tick)
            else
                -- 管道尚未就绪：按节拍重试，避免每 tick 空转。
                last_request_tick = pump_tick
            end
        end
        return
    end

    -- 目标未变、关键帧帧已显示且源足够快：停住 300ms 后追加一次精确校正。
    if options.exact_seek
        and last_completed_target == target
        and last_completed_mode == "keyframes"
        and last_exact_target ~= target
        and (latency_ticks == nil or latency_ticks <= EXACT_MAX_LATENCY_TICKS)
        and pump_tick - target_stable_tick >= EXACT_REFINE_TICKS
    then
        if send_seek(target, "exact") then
            last_exact_target = target
            dbg("refine exact %.3f (tick %d)", target, pump_tick)
        else
            target_stable_tick = pump_tick
        end
    end
end

local function on_seek_tick()
    pump_tick = pump_tick + 1
    pump_seek()
end
local seek_pump = mp.add_periodic_timer(0.015, on_seek_tick)
seek_pump:kill()

local function check_new_thumb()
    -- the slave might start writing to the file after checking existance and
    -- validity but before actually moving the file, so move to a temporary
    -- location before validity check to make sure everything stays consistant
    -- and valid thumbnails don't get overwritten by invalid ones
    local tmp = options.thumbnail..".tmp"
    move_file(options.thumbnail, tmp)
    local finfo = mp.utils.file_info(tmp)
    if not finfo then return false end
    spawn_waiting = false
    local w, h = real_res(effective_w, effective_h, finfo.size)
    if w then -- only accept valid thumbnails（尺寸不符的残帧会被丢弃，等下一帧完整输出）
        -- 收到完整帧即视为在途请求完成（无论随后是否因离开进度条而丢弃）。
        local done_target = inflight_target
        local done_mode = inflight_mode
        local done_started = inflight_start_tick
        if done_target ~= nil then
            inflight_target = nil
            inflight_mode = nil
            if done_mode == "keyframes" then
                local lat = pump_tick - done_started
                if lat < 1 then lat = 1 end
                if latency_ticks then
                    latency_ticks = latency_ticks * 0.7 + lat * 0.3
                else
                    latency_ticks = lat
                end
                target_stable_tick = pump_tick
            end
            last_completed_target = done_target
            last_completed_mode = done_mode
        end
        dbg("frame accepted target=%.3f requested=%.3f mode=%s latency=%s", done_target or -1, last_requested_target or -1, tostring(done_mode), latency_ticks and string.format("%.0f", latency_ticks) or "?")
        -- 刚重新进入进度条时，上一轮遗留的旧目标帧只丢弃一次；
        -- 之后无论鼠标怎么移动，新完成的帧都要接收并绘制，
        -- 否则连续拖动时会被反复丢弃，画面永远不更新。
        if show_thumbnail and discard_stale and last_requested_target ~= last_seek_time then
            discard_stale = false
            os.remove(tmp)
            return false
        end
        discard_stale = false
        move_file(tmp, options.thumbnail..".bgra")
        real_w, real_h = w, h
        if real_w and (real_w ~= last_real_w or real_h ~= last_real_h) then
            last_real_w, last_real_h = real_w, real_h
            info(real_w, real_h)
        end
        if not show_thumbnail then
            file_timer:kill()
        end
        return true
    end

    return false
end

file_timer = mp.add_periodic_timer(file_check_period, function()
    if check_new_thumb() then
        draw(real_w, real_h, script_name)
    end
end)
file_timer:kill()

local function clear()
    -- 若有请求在途，保留 file_timer 直到它完成并更新缓存（draw 会自动隐藏）；
    -- 否则停止 60Hz 轮询。
    if inflight_target == nil then
        file_timer:kill()
    elseif not file_timer:is_enabled() then
        file_timer:resume()
    end
    seek_pump:kill()
    draw_timer:kill()
    if options.quit_after_inactivity > 0 then
        if show_thumbnail or activity_timer:is_enabled() then
            activity_timer:kill()
        end
        activity_timer:resume()
    end
    last_seek_time = nil
    show_thumbnail = false
    discard_stale = true
    -- 下一次悬停应立即发送新目标，不受上一轮节流间隔影响。
    last_request_tick = -1000
    last_x = nil
    last_y = nil
    if script_name then return end
    if pre_0_30_0 then
        mp.command_native({"overlay-remove", options.overlay_id})
    else
        mp.command_native_async({"overlay-remove", options.overlay_id}, function() end)
    end
end

-- 后台预取：非悬停状态下把缩略图缓存刷新到当前播放位置附近。
-- 这样首次悬停就能显示与正在观看内容相关的真实画面，而不是片头黑帧；
-- 对慢速原盘流（单次 seek 数秒）尤其重要。
local prefetch_timer = mp.add_periodic_timer(0.5, function()
    if disabled or show_thumbnail then return end
    local pos = mp.get_property_number("time-pos", 0) or 0
    local duration = mp.get_property_number("duration", 0) or 0
    if pos <= 0.5 or duration <= 0 then return end
    if web_mode ~= false and proxy_preview_parts() then
        if web_inflight or pump_tick < web_next_try_tick then return end
        local bucket = math.floor(pos / 4) * 4
        if last_completed_target ~= nil and math.abs(pos - last_completed_target) < PREFETCH_DISTANCE then
            return
        end
        if web_last_bucket == bucket then return end
        if start_web_preview(pos) then
            dbg("web prefetch current %.3f bucket=%.0f", pos, bucket)
        end
        return
    end
    if not spawned or inflight_target ~= nil then return end
    if last_completed_target ~= nil and math.abs(pos - last_completed_target) < PREFETCH_DISTANCE then
        return
    end
    if last_requested_target ~= nil and math.abs(pos - last_requested_target) < PREFETCH_DISTANCE then
        return
    end
    if send_seek(pos, "keyframes") then
        dbg("prefetch current %.3f (tick %d)", pos, pump_tick)
        if not file_timer:is_enabled() then file_timer:resume() end
    end
end)

local function quit()
    activity_timer:kill()
    if show_thumbnail then
        activity_timer:resume()
        return
    end
    run("quit")
    spawned = false
    last_requested_target = nil
    inflight_target = nil
    inflight_mode = nil
    -- 不重置 real_w/real_h：保留上一帧的尺寸，子进程重新拉起期间
    -- 仍可先把旧帧画出来，避免预览区域变成空白。
    clear()
end

-- quit_after_inactivity=0 表示常驻；mpv 的 timeout 不允许 0 秒，
-- 这里用 1 小时占位，随后立即 kill。
activity_timer = mp.add_timeout(options.quit_after_inactivity > 0 and options.quit_after_inactivity or 3600, quit)
activity_timer:kill()

local function thumb(time, r_x, r_y, script)
    if disabled then return end

    time = tonumber(time)
    if time == nil then return end

    if r_x == "" or r_y == "" then
        x, y = nil, nil
    else
        x, y = math.floor(r_x + 0.5), math.floor(r_y + 0.5)
    end

    script_name = script
    if last_x ~= x or last_y ~= y or not show_thumbnail then
        local first_show = not show_thumbnail
        show_thumbnail = true
        last_x, last_y = x, y
        -- 首次出现立即绘制；之后跟随鼠标移动时限频重绘，避免卡顿。
        if first_show then
            draw(real_w, real_h, script)
        elseif not draw_timer:is_enabled() then
            draw_timer:resume()
        end
    end

    if options.quit_after_inactivity > 0 then
        if show_thumbnail or activity_timer:is_enabled() then
            activity_timer:kill()
        end
        activity_timer:resume()
    end

    if time == last_seek_time then
        -- 同一位置可能只是鼠标微动：确保泵还在跑（例如首帧尚未绘制时）。
        if show_thumbnail and not seek_pump:is_enabled() then seek_pump:resume() end
        return
    end
    last_seek_time = time
    if not seek_pump:is_enabled() then seek_pump:resume() end
    if not file_timer:is_enabled() then file_timer:resume() end
    pump_seek()
end

local function watch_changes()
    if not dirty or not properties["video-out-params"] then return end
    dirty = false

    local old_w = effective_w
    local old_h = effective_h

    calc_dimensions()

    local full_vf = vf_string(filters_all, true)
    local rotate = properties["video-rotate"] or 0

    local first_run = not initialised
    initialised = true

    local resized = old_w ~= effective_w or
        old_h ~= effective_h or
        (last_rotate % 180) ~= (rotate % 180) or
        par ~= last_par or last_crop ~= properties["video-crop"]

    if resized or first_run then
        last_rotate = rotate
        info(effective_w, effective_h)
    elseif last_has_vid ~= has_vid and has_vid ~= 0 then
        info(effective_w, effective_h)
    end

    if spawned then
        if resized then
            -- 只有输出尺寸/旋转/裁剪变化才需要重拉子进程（image2 不支持中途改尺寸）
            local seek_time = last_seek_time
            run("quit")
            clear()
            spawned = false
            spawn(seek_time or mp.get_property_number("time-pos", 0))
            last_full_vf = full_vf
            if seek_time then
            end
            file_timer:resume()
        else
            if rotate ~= last_rotate then
                run("set video-rotate "..rotate)
            end
            -- 色调映射等滤镜变化只做运行时 vf set，绝不重拉子进程：
            -- HDR 元数据晚到时会改变 vf 字符串，旧逻辑把它当成“尺寸变化”，
            -- 以 --start=time-pos 重开子进程并丢弃预热的连接。
            if full_vf ~= last_full_vf then
                run("vf set "..full_vf)
                last_full_vf = full_vf
            end
        end
    else
        last_full_vf = full_vf
    end

    last_rotate = rotate
    last_par = par
    last_crop = properties["video-crop"]
    last_has_vid = has_vid

    -- 首次进入该文件时无条件预墨（以前依赖 resized 变化，16:9 的 4K 源
    -- 默认 320x180 与计算值相同，resized=false 导致 spawn_first 永不触发，
    -- 首次悬停才冷启动子进程，原盘/网络源要等很久甚至看不到预览）。
    if not spawned and not disabled and options.spawn_first and (resized or first_run) then
        -- 代理播放优先由 fnOS 服务端预览接口提供缩略图，不再预墨 4K 本地子进程；
        -- 只有确认服务端接口不可用（web_mode=false）后才启动本地子进程。
        if not (proxy_preview_parts() and web_mode ~= false) then
            spawn(0)
            last_full_vf = full_vf
            file_timer:resume()
        end
    end
end

local function update_property(name, value)
    properties[name] = value
end

local function update_property_dirty(name, value)
    properties[name] = value
    dirty = true
    if name == "tone-mapping" then
        last_tone_mapping = nil
    end
end

local function update_tracklist(name, value)
    -- current-tracks shim
    for _, track in ipairs(value) do
        if track.type == "video" and track.selected then
            properties["current-tracks/video"] = track
            return
        end
    end
end

local function sync_changes(prop, val)
    update_property(prop, val)
    if val == nil then return end

    if type(val) == "boolean" then
        if prop == "vid" then
            has_vid = 0
            last_has_vid = 0
            info(effective_w, effective_h)
            clear()
            return
        end
        val = val and "yes" or "no"
    end

    if prop == "vid" then
        has_vid = 1
    end

    if not spawned then return end

    run("set "..prop.." "..val)
    dirty = true
end

local function file_load()
    clear()
    -- 先显式结束旧的缩略图子进程：playback_only 通常会随文件结束回收，
    -- 但这里再确认一次，避免旧子进程继续写同一个输出文件造成串集。
    run("quit")
    spawned = false
    -- 切到新文件时才清理旧缩略图，避免显示上一集的画面
    remove_thumbnail_files()
    real_w, real_h = nil, nil
    last_real_w, last_real_h = nil, nil
    last_tone_mapping = nil
    last_seek_time = nil
    last_requested_target = nil
    last_completed_target = nil
    last_completed_mode = nil
    inflight_target = nil
    inflight_mode = nil
    latency_ticks = nil
    last_exact_target = nil
    initialised = false
    last_request_tick = -1000
    target_stable_tick = pump_tick
    discard_stale = false
    -- 取消旧文件仍在途的服务端预览回调；关闭失败回退后的 web_mode 保持不变
    web_seq = web_seq + 1
    web_inflight = false
    web_last_bucket = nil
    web_failures = 0
    web_next_try_tick = 0
    if info_timer then
        info_timer:kill()
        info_timer = nil
    end

    calc_dimensions()
    info(effective_w, effective_h)
end

local function shutdown()
    run("quit")
    remove_thumbnail_files()
    if os_name ~= "windows" then
        os.remove(options.socket)
        os.remove(options.socket..".run")
    end
end

mp.observe_property("current-tracks/video", "native", function(name, value)
    if pre_0_33_0 then
        mp.unobserve_property(update_tracklist)
        pre_0_33_0 = false
    end
    update_property(name, value)
end)

mp.observe_property("track-list", "native", update_tracklist)
mp.observe_property("display-hidpi-scale", "native", update_property_dirty)
mp.observe_property("video-out-params", "native", update_property_dirty)
mp.observe_property("video-params", "native", update_property_dirty)
mp.observe_property("vf", "native", update_property_dirty)
mp.observe_property("tone-mapping", "native", update_property_dirty)
mp.observe_property("demuxer-via-network", "native", update_property)
mp.observe_property("stream-open-filename", "native", update_property)
mp.observe_property("macos-app-activation-policy", "native", update_property)
mp.observe_property("current-vo", "native", update_property)
mp.observe_property("video-rotate", "native", update_property)
mp.observe_property("video-crop", "native", update_property)
mp.observe_property("path", "native", update_property)
mp.observe_property("vid", "native", sync_changes)
mp.observe_property("edition", "native", sync_changes)

mp.register_script_message("thumb", thumb)
mp.register_script_message("clear", clear)

mp.register_event("file-loaded", file_load)
mp.register_event("shutdown", shutdown)

mp.register_idle(watch_changes)
