-- fntv_resume.lua
--
-- 起播续播定位。
--
-- 背景：应用启动 MPV 时会带整季播放列表起播，续播位置曾经通过
-- `--start=<秒数>` 传入。但 mpv 的 start 是“逐文件生效”的选项，
-- 切到下一集（playlist-next）时仍会沿用同一个 start，表现为
-- 下一集进度条停在上集的起播位置；该选项在运行时又无法清零
-- （--reset-on-next-file 只会恢复成启动时的值）。
--
-- 因此改为：不再给 mpv 传 --start，由本脚本在“首个文件加载完成”后
-- seek 一次。只影响本次起播的那一集，之后切集从 0 开始。

local mp = require 'mp'
local msg = require 'mp.msg'

-- 该 mpv 构建的 mp.get_opt 需要完整键名（<脚本名>-<选项名>）
local opt_name = mp.get_script_name() .. '-resume-seconds'
local seconds = tonumber(mp.get_opt(opt_name)) or 0

-- 没有续播位置（0 秒）或参数非法时不介入
if seconds <= 0 then
    return
end

local applied = false

mp.register_event('file-loaded', function()
    if applied then
        return
    end
    applied = true

    -- 兜底：接近片尾的续播点直接忽略，避免 seek 到 EOF
    local duration = mp.get_property_number('duration')
    if duration and duration > 0 and seconds >= duration - 30 then
        msg.info('续播位置接近片尾，已忽略: ' .. tostring(seconds))
        return
    end

    msg.info('续播定位: ' .. tostring(seconds) .. ' 秒')
    mp.commandv('seek', tostring(seconds), 'absolute', 'exact')
end)
