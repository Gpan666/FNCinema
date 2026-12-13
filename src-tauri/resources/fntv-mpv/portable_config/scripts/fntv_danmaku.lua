-- 飞牛影视弹幕网桥
-- 用途：本应用的播放列表标题形如「第 3 集 剧名」，uosc_danmaku 自带的自动匹配无法解析，
-- 因此这里读取 media-title，向 danmu_api（兼容弹弹play 协议）匹配出 episodeId，
-- 再交给 uosc_danmaku 渲染。只负责「找弹幕」，不负责渲染。

local msg = require("mp.msg")
local utils = require("mp.utils")
local opt = require("mp.options")
-- mp.input 是独立模块（mpv 0.39+），不是 mp.input 字段
local has_input, input = pcall(require, "mp.input")

local options = {
    -- 由主程序通过 --script-opts-append 注入，形如 http://<服务器IP>:9321/<TOKEN>
    api_server = "",
    -- 平台优先级（danmu_api 的 @平台 语法），留空表示由服务端自动选择
    platform = "",
    -- 主程序写入的匹配名文件（JSON 数组，按播放列表下标），优先于 media-title
    match_file = "",
    -- 时长下限（秒），过滤预告片/片头等短内容
    min_duration = 60,
}
opt.read_options(options, "fntv_danmaku")

if options.api_server == "" then
    msg.info("未配置弹幕服务地址，自动弹幕已跳过")
    return
end

local API = options.api_server:gsub("/+$", "")
local HISTORY_PATH = mp.command_native({ "expand-path", "~~/danmaku-history.json" })

local function url_encode(text)
    return (text:gsub("([^%w%-%._~])", function(char)
        return string.format("%%%02X", string.byte(char))
    end))
end

local function json_escape(text)
    return (text:gsub("\\", "\\\\"):gsub('"', '\\"'):gsub("[\r\n]", " "))
end

local function read_file(path)
    local file = io.open(path, "r")
    if not file then return nil end
    local content = file:read("*a")
    file:close()
    return content
end

-- 读取主程序按播放列表下标写入的匹配名（剧名 SxxExx）
local MATCH_TITLES = {}
if options.match_file ~= "" then
    local raw = read_file(options.match_file)
    if raw then
        local ok, list = pcall(utils.parse_json, raw)
        if ok and type(list) == "table" then
            MATCH_TITLES = list
        end
    end
end

local function resolve_match_title(media_title)
    local index = math.floor(tonumber(mp.get_property_number("playlist-pos", 0)) or 0)
    local title = MATCH_TITLES[index + 1]
    if type(title) == "string" and title ~= "" then
        return title
    end
    return media_title
end

-- 尊重弹幕总开关：用户关掉弹幕后不再自动加载，避免强行弹出
-- 历史文件不存在（首次使用）时默认开启
local function danmaku_enabled()
    local raw = read_file(HISTORY_PATH)
    if not raw then return true end
    local ok, data = pcall(utils.parse_json, raw)
    if not ok or type(data) ~= "table" then return true end
    return data["show_danmaku"] ~= false
end

-- 解析「第 3 集 剧名」以及常见的 SxxExx 形式
-- 返回：剧名, 集数(电影为 nil), 是否电影
local function parse_media_title(raw)
    local title = (raw or ""):gsub("[\r\n]", " "):gsub("^%s+", ""):gsub("%s+$", "")
    if title == "" then return nil end

    -- 注意：Lua 的字符类按字节匹配，中文不能写进 []，否则会从半个字符处切开
    local episode, name = title:match("^第%s*(%d+)%s*集%s*(.+)$")
    if not (episode and name) then
        episode, name = title:match("^第%s*(%d+)%s*话%s*(.+)$")
    end
    if episode and name and name ~= "" then
        return name, tonumber(episode), false
    end

    local name2, episode2 = title:match("^(.-)%s*第%s*(%d+)%s*集%s*$")
    if not episode2 then
        name2, episode2 = title:match("^(.-)%s*第%s*(%d+)%s*话%s*$")
    end
    if episode2 and name2 and name2 ~= "" then
        return name2, tonumber(episode2), false
    end

    local name3, _, episode3 = title:match("^(.-)%s*[sS](%d+)[eE](%d+)%s*$")
    if episode3 and name3 and name3 ~= "" then
        return name3, tonumber(episode3), false
    end

    return title, nil, true
end

local function request(url, body, callback)
    local args = {
        "curl", "-s", "-L", "-m", "20",
        "-H", "Accept: application/json",
        "-H", "User-Agent: fntv_danmaku/1.0",
    }
    if body then
        table.insert(args, "-X")
        table.insert(args, "POST")
        table.insert(args, "-H")
        table.insert(args, "Content-Type: application/json")
        table.insert(args, "-d")
        table.insert(args, body)
    end
    table.insert(args, url)

    mp.command_native_async({
        name = "subprocess",
        args = args,
        capture_stdout = true,
        capture_stderr = true,
        playback_only = false,
    }, function(success, result)
        if not success or not result or result.status ~= 0 then
            msg.warn("弹幕接口请求失败: " .. url)
            callback(nil)
            return
        end
        local ok, data = pcall(utils.parse_json, result.stdout or "")
        callback(ok and data or nil)
    end)
end

local function load_danmaku(episode_id, anime_title, episode_title)
    mp.commandv(
        "script-message-to", "uosc_danmaku", "fntv-load-danmaku",
        tostring(episode_id), anime_title or "", episode_title or ""
    )
end

-- 首选：用文件名直接匹配，danmu_api 支持「剧名 S01E03」和「剧名 S01E03 @qiyi」
local function match_by_name(name, episode, is_movie, callback)
    local file_name
    if is_movie then
        file_name = name
    else
        file_name = string.format("%s S01E%02d", name, episode or 1)
    end
    if options.platform ~= "" then
        file_name = file_name .. " @" .. options.platform
    end

    local body = string.format(
        '{"fileName":"%s","matchMode":"fileNameOnly"}',
        json_escape(file_name)
    )
    request(API .. "/api/v2/match", body, function(data)
        if data and data.isMatched and data.matches and data.matches[1] then
            local match = data.matches[1]
            callback(match.episodeId, match.animeTitle, match.episodeTitle)
        else
            callback(nil)
        end
    end)
end

-- 兜底：按剧名搜索，再按集数在剧集列表里找
local function search_fallback(name, episode, is_movie, callback)
    request(API .. "/api/v2/search/anime?keyword=" .. url_encode(name), nil, function(data)
        local list = data and data.animes
        if not list or #list == 0 then
            callback(nil)
            return
        end

        local picked = nil
        for _, anime in ipairs(list) do
            local type_name = tostring(anime.type or "")
            local is_movie_type = type_name:find("电影") or type_name:find("movie")
                or type_name:find("剧场版")
            if is_movie == true and is_movie_type then
                picked = anime
                break
            elseif is_movie == false and not is_movie_type then
                picked = anime
                break
            end
        end
        picked = picked or list[1]

        local bangumi_id = tostring(picked.bangumiId or picked.animeId or "")
        if bangumi_id == "" then
            callback(nil)
            return
        end

        request(API .. "/api/v2/bangumi/" .. bangumi_id, nil, function(detail)
            local bangumi = detail and detail.bangumi
            local episodes = bangumi and bangumi.episodes
            if not episodes or #episodes == 0 then
                callback(nil)
                return
            end

            local target = nil
            for _, item in ipairs(episodes) do
                if episode and tonumber(item.episodeNumber) == episode then
                    target = item
                    break
                end
            end
            target = target or episodes[1]

            if target then
                callback(
                    target.episodeId,
                    bangumi.animeTitle or picked.animeTitle,
                    target.episodeTitle
                )
            else
                callback(nil)
            end
        end)
    end)
end

local last_key = nil

-- 真正开始匹配：解析标题 → /match → 兜底搜索 → 交给 uosc_danmaku
local function start_match(media_title)
    local name, episode, is_movie = parse_media_title(resolve_match_title(media_title))
    if not name or name == "FNCinema" then
        msg.verbose("标题无法解析，跳过：" .. tostring(media_title))
        return
    end

    if episode then
        msg.info(string.format("弹幕匹配开始：%s（第 %s 集）", name, tostring(episode)))
    else
        msg.info("弹幕匹配开始：" .. name)
    end
    match_by_name(name, episode, is_movie, function(episode_id, anime_title, episode_title)
        if episode_id then
            msg.info(string.format(
                "弹幕匹配成功：%s / %s（id=%s）",
                anime_title or name, episode_title or "", tostring(episode_id)
            ))
            load_danmaku(episode_id, anime_title, episode_title)
            return
        end
        search_fallback(name, episode, is_movie, function(fallback_id, fallback_anime, fallback_episode)
            if fallback_id then
                load_danmaku(fallback_id, fallback_anime, fallback_episode)
            else
                mp.osd_message("未找到弹幕，可按 Ctrl+d 手动搜索", 4)
            end
        end)
    end)
end

mp.register_event("file-loaded", function()
    if not danmaku_enabled() then
        msg.verbose("弹幕总开关为关闭，跳过自动加载")
        return
    end

    local path = mp.get_property("path") or ""
    local media_title = mp.get_property("media-title") or ""
    local key = path .. "|" .. media_title
    if key == last_key then return end
    last_key = key

    local video = mp.get_property_native("current-tracks/video")
    if not video or video.image or video.albumart then
        msg.verbose("非视频内容，跳过")
        return
    end

    local duration = mp.get_property_number("duration", 0)
    if duration > 0 then
        if duration < options.min_duration then
            msg.verbose(string.format("时长不足（%s 秒），跳过", tostring(duration)))
            return
        end
        start_match(media_title)
        return
    end

    -- 网络流起播时 duration 往往还是 0，短暂等待后再判定；仍为 0 也照常匹配
    mp.add_timeout(2, function()
        local waited = mp.get_property_number("duration", 0)
        if waited > 0 and waited < options.min_duration then
            msg.verbose(string.format("时长不足（%s 秒），跳过", tostring(waited)))
            return
        end
        start_match(media_title)
    end)
end)

---------------- 播放器内：选择弹幕平台 ----------------

local PLATFORMS = {
    { title = "自动（服务端优选）", value = "auto" },
    { title = "B站", value = "bilibili" },
    { title = "腾讯", value = "tencent" },
    { title = "爱奇艺", value = "qiyi" },
    { title = "优酷", value = "youku" },
    { title = "芒果", value = "migu" },
}

local function reload_current()
    if not danmaku_enabled() then
        mp.osd_message("弹幕已关闭，按 j 开启", 3)
        return
    end
    local media_title = mp.get_property("media-title") or ""
    last_key = (mp.get_property("path") or "") .. "|" .. media_title
    start_match(media_title)
end

local function choose_platform()
    if not has_input or not input then
        mp.osd_message("当前 MPV 不支持菜单，请升级 MPV", 3)
        return
    end
    local items = {}
    for _, platform in ipairs(PLATFORMS) do
        table.insert(items, platform.title)
    end

    -- mpv 0.41+ 的 mp.input 接口是单表参数：{ prompt, items, submit }
    local ok, err = pcall(input.select, {
        prompt = "选择弹幕平台",
        items = items,
        submit = function(id, index)
            local chosen = PLATFORMS[tonumber(index) or 1]
            if not chosen then
                for _, platform in ipairs(PLATFORMS) do
                    if platform.title == id then chosen = platform end
                end
            end
            chosen = chosen or PLATFORMS[1]

            options.platform = (chosen.value == "auto") and "" or chosen.value
            mp.osd_message("弹幕平台：" .. chosen.title, 3)
            reload_current()
        end,
    })
    if not ok then
        msg.error("打开弹幕平台菜单失败: " .. tostring(err))
        mp.osd_message("打开菜单失败，请查看日志", 3)
    end
end

mp.register_script_message("fntv-danmaku-platform-menu", choose_platform)
mp.add_key_binding("Alt+d", "fntv-danmaku-platform", choose_platform)

-- 在 uosc 控件条挂一个「弹幕平台」按钮（脚本比 uosc 先加载，延迟注册）
mp.add_timeout(1, function()
    mp.commandv(
        "script-message-to", "uosc", "set-button", "danmaku_platform",
        '{"icon":"subscriptions","command":"script-message fntv-danmaku-platform-menu","tooltip":"弹幕平台"}'
    )
end)
