-- fntv_tracks.lua
--
-- 字幕轨道记忆与自动选择。
--
-- 背景：
--   1) 应用每次播放都会生成带随机 session 的代理 URL
--      （.../playvideo/<itemGuid>?session=...&sourceIndex=0）。
--      mpv 的 save-position-on-quit / watch_later 按完整 URL 哈希保存，
--      session 一变文件名就变，所以用户手动选的 sid 永远恢复不了。
--   2) 蓝光原盘/ISO/REMUX 经代理输出为 MPEG-TS 时，内嵌 PGS 字幕轨
--      在 mpv 中没有 language/title/default 元数据，mpv 无法自动挑中文字幕。
--
-- 方案：
--   * 按稳定 itemGuid（URL 中的 /playvideo/<guid>）保存用户选过的字幕轨，
--     下次打开同一部影片/同一集时自动恢复；用户关闭字幕也记住。
--   * 没有历史记录时，根据字幕轨的 language / title 自动优先选简体中文，
--     其次繁体中文、中英双语等；没有中文线索时保持 mpv 默认行为。
--   * 偏好保存在 ~~/fntv_track_prefs.json（用户 mpv 配置目录），升级覆盖脚本不会丢。

local mp = require 'mp'
local msg = require 'mp.msg'
local utils = require 'mp.utils'

local PREFS_FILE = utils.join_path(mp.command_native({"expand-path", "~~/"}), "fntv_track_prefs.json")

local prefs = {}
local active_key = nil
local active_guid = nil
local ready = false
local applying = false
local apply_timer = nil
local ready_timer = nil

local function load_prefs()
    local f = io.open(PREFS_FILE, "r")
    if not f then
        prefs = {}
        return
    end
    local content = f:read("*a")
    f:close()
    local ok, data = pcall(utils.parse_json, content or "")
    if ok and type(data) == "table" then
        prefs = data
    else
        prefs = {}
    end
end

local function save_prefs()
    local ok, text = pcall(utils.format_json, prefs)
    if not ok or not text then
        msg.warn("保存字幕偏好失败: 无法序列化")
        return
    end
    local f = io.open(PREFS_FILE, "w")
    if not f then
        msg.warn("保存字幕偏好失败: 无法写入 " .. PREFS_FILE)
        return
    end
    f:write(text)
    f:close()
end

local function current_key()
    local path = mp.get_property("path") or ""
    local guid = path:match("/playvideo/([%w]+)")
    if guid then
        active_guid = guid
        return "guid:" .. guid
    end
    active_guid = nil
    if path ~= "" then
        return "path:" .. path
    end
    return "title:" .. tostring(mp.get_property("media-title") or "unknown")
end

local function sub_tracks()
    local list = mp.get_property_native("track-list") or {}
    local out = {}
    for _, track in ipairs(list) do
        if track.type == "sub" then
            out[#out + 1] = track
        end
    end
    return out
end

local function normalize_sid(value)
    if value == nil or value == false or value == "no" then
        return nil
    end
    return tonumber(value)
end

local function track_sig(track)
    return table.concat({
        tostring(track.lang or ""):lower(),
        tostring(track.title or ""):lower(),
        tostring(track.codec or ""):lower(),
        tostring(track.forced == true),
    }, "|")
end

local function find_saved_track(list, entry)
    local want_id = tonumber(entry.sid)
    local want_sig = entry.sig
    -- 1) 同 id 且签名一致：同一片源最准确
    if want_id and want_sig then
        for _, track in ipairs(list) do
            if track.id == want_id and track_sig(track) == want_sig then
                return track
            end
        end
    end
    -- 2) 仅同 id：同一片源但元数据在两次播放间解析差异
    if want_id then
        for _, track in ipairs(list) do
            if track.id == want_id then
                return track
            end
        end
    end
    -- 3) 签名一致（如换成另一个片源版本时轨道编号变化）
    if want_sig and want_sig ~= "" then
        for _, track in ipairs(list) do
            if track_sig(track) == want_sig then
                return track
            end
        end
    end
    -- 4) 同一字幕序号兜底
    local idx = tonumber(entry.sub_index)
    if idx and list[idx] then
        return list[idx]
    end
    return nil
end

local function lang_is_chinese(lang)
    lang = tostring(lang or ""):lower()
    if lang == "" then return false end
    return lang == "zh" or lang == "chi" or lang == "zho" or lang == "cmn"
        or lang == "chs" or lang == "cht" or lang == "zh-cn" or lang == "zh-tw"
        or lang == "zh-hans" or lang == "zh-hant" or lang == "zh-hk" or lang == "zh-sg"
        or lang:find("chinese", 1, true) ~= nil
        or lang:match("^zh") ~= nil
end

local function sub_score(track)
    local title = tostring(track.title or ""):lower()
    local lang = tostring(track.lang or ""):lower()
    local score = 0

    if lang_is_chinese(lang) then
        score = score + 100
    end

    local keywords = {
        { "简体中文", 55 }, { "简体", 50 }, { "简中", 50 }, { "simplified", 45 }, { "chs", 35 }, { "简", 12 },
        { "繁体中文", 50 }, { "繁体", 45 }, { "繁中", 45 }, { "traditional", 40 }, { "cht", 35 }, { "繁", 12 },
        { "中英", 35 }, { "双语", 35 }, { "中文", 30 }, { "中字", 30 }, { "chinese", 25 },
        { "国语", 30 }, { "普通话", 30 }, { "chs&eng", 35 }, { "cht&eng", 35 },
    }
    local matched_title = false
    for _, kw in ipairs(keywords) do
        local needle, points = kw[1], kw[2]
        if title:find(needle, 1, true) then
            score = score + points
            matched_title = true
            break
        end
    end
    if not matched_title then
        for _, kw in ipairs(keywords) do
            local needle, points = kw[1], kw[2]
            if lang:find(needle, 1, true) then
                score = score + points
                break
            end
        end
    end

    -- 既没有中文语言标记，也没有中文标题线索：不参与自动挑选
    if not lang_is_chinese(lang) and not matched_title then
        return 0
    end

    if track.default then score = score + 5 end
    -- 强制字幕通常是片头/外语对白提示，有完整字幕时优先完整字幕
    if track.forced then score = score - 20 end
    if track.external then score = score + 2 end

    local codec = tostring(track.codec or ""):lower()
    if codec == "subrip" or codec == "srt" or codec == "ass" or codec == "ssa"
        or codec == "webvtt" or codec == "mov_text" or codec == "text" then
        score = score + 5
    elseif codec == "hdmv_pgs_subtitle" or codec == "dvd_subtitle" then
        score = score - 2
    end
    return score
end

local function pick_preferred(list)
    local best, best_score = nil, 0
    for _, track in ipairs(list) do
        local score = sub_score(track)
        if score > best_score then
            best, best_score = track, score
        end
    end
    return best, best_score
end

local function record_choice(sid)
    if not active_key then return end
    local entry = prefs[active_key] or {}
    if sid then
        local list = sub_tracks()
        for idx, track in ipairs(list) do
            if track.id == sid then
                entry.sid = sid
                entry.sub_index = idx
                entry.sig = track_sig(track)
                entry.off = false
                break
            end
        end
        if entry.sid ~= sid then
            -- 当前 sid 不在 track-list 中（极少见），仍按 id 记住
            entry.sid = sid
            entry.off = false
        end
        prefs[active_key] = entry
        msg.info(string.format("已记住字幕选择: key=%s sid=%s", active_key, tostring(sid)))
    else
        entry.off = true
        entry.sid = nil
        prefs[active_key] = entry
        msg.info(string.format("已记住字幕关闭: key=%s", active_key))
    end
    save_prefs()
end

local function apply_track_choice(key)
    local list = sub_tracks()
    if #list == 0 then return end

    local current = normalize_sid(mp.get_property_native("sid"))
    local entry = prefs[key]

    if entry then
        if entry.off then
            if current then
                mp.commandv("set", "sid", "no")
                msg.info("已恢复上次字幕设置: 关闭")
            end
            return
        end
        local target = find_saved_track(list, entry)
        if target then
            if current ~= target.id then
                mp.set_property_number("sid", target.id)
            end
            msg.info(string.format("已恢复上次字幕轨道: sid=%s", tostring(target.id)))
            return
        end
        -- 历史记录找不到对应轨道时，继续走自动中文选择
    end

    -- 无历史记录：自动优先中文字幕（只覆盖 mpv 的默认选择，不硬编码）
    local best, score = pick_preferred(list)
    if best and score > 0 then
        local current_track = nil
        if current then
            for _, track in ipairs(list) do
                if track.id == current then
                    current_track = track
                    break
                end
            end
        end
        local current_is_preferred = current_track and sub_score(current_track) >= score
        if not current_is_preferred then
            mp.set_property_number("sid", best.id)
            msg.info(string.format("自动选择中文字幕轨道: sid=%s score=%d", tostring(best.id), score))
        end
    end
end

local function on_file_loaded()
    ready = false
    applying = true
    active_key = current_key()

    if apply_timer then apply_timer:kill() end
    if ready_timer then ready_timer:kill() end

    -- 等 mpv 完成默认轨道选择后再应用偏好，避免与内建自动选择打架
    apply_timer = mp.add_timeout(0.15, function()
        apply_track_choice(active_key)
        ready_timer = mp.add_timeout(0.15, function()
            applying = false
            ready = true
        end)
    end)
end

local function on_file_end()
    ready = false
    applying = true
    if apply_timer then apply_timer:kill(); apply_timer = nil end
    if ready_timer then ready_timer:kill(); ready_timer = nil end
    active_key = nil
    active_guid = nil
end

mp.observe_property("sid", "native", function(_, value)
    if applying or not ready or not active_key then return end
    local sid = normalize_sid(value)
    record_choice(sid)
end)

load_prefs()
mp.register_event("file-loaded", on_file_loaded)
mp.register_event("end-file", on_file_end)
