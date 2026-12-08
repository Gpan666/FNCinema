//! TMDB 图片源：按标题/年份/IMDb ID 查找高清海报与背景图。
//! 支持 v3 API Key 与 v4 Bearer Token，可选 HTTP 代理。

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

use crate::state::AppState;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkQuery {
    pub title: String,
    #[serde(default)]
    pub original_title: Option<String>,
    #[serde(default)]
    pub year: Option<String>,
    /// tv / movie
    #[serde(default = "default_media")]
    pub media_type: String,
    #[serde(default)]
    pub imdb_id: Option<String>,
}

fn default_media() -> String {
    "movie".to_string()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditsQuery {
    pub title: String,
    #[serde(default)]
    pub original_title: Option<String>,
    #[serde(default)]
    pub year: Option<String>,
    #[serde(default = "default_media")]
    pub media_type: String,
    #[serde(default)]
    pub imdb_id: Option<String>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Artwork {
    pub backdrop: Option<String>,
    pub poster: Option<String>,
    pub logo: Option<String>,
    /// 同一部影片的更多高清背景图（用于首页轮播多图）
    pub backdrops: Vec<String>,
    pub tmdb_id: Option<i64>,
}

fn http(proxy: Option<&str>) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .user_agent("FNTV-Tauri/0.1");
    if let Some(proxy) = proxy.map(str::trim).filter(|p| !p.is_empty()) {
        builder = builder
            .proxy(reqwest::Proxy::all(proxy).map_err(|e| format!("代理地址无效: {}", e))?);
    }
    builder.build().map_err(|e| format!("创建 TMDB 客户端失败: {}", e))
}

fn is_bearer(key: &str) -> bool {
    key.trim_start().starts_with("eyJ")
}

async fn get_json(
    client: &reqwest::Client,
    key: &str,
    url: &str,
    params: &[(&str, &str)],
) -> Result<Value, String> {
    let mut req = client.get(url);
    if is_bearer(key) {
        req = req.bearer_auth(key.trim());
    } else {
        req = req.query(&[("api_key", key.trim())]);
    }
    req = req.query(params);
    let resp = req.send().await.map_err(|e| format!("TMDB 请求失败: {}", e))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        let brief: String = body.chars().take(180).collect();
        return Err(format!("TMDB {}: {}", status, brief));
    }
    resp.json().await.map_err(|e| format!("解析 TMDB 响应失败: {}", e))
}

async fn find_by_imdb(
    client: &reqwest::Client,
    key: &str,
    imdb: &str,
    media: &str,
) -> Result<Option<Value>, String> {
    let url = format!("https://api.themoviedb.org/3/find/{}", imdb);
    let value = get_json(
        client,
        key,
        &url,
        &[("external_source", "imdb_id"), ("language", "zh-CN")],
    )
    .await?;
    let key_name = if media == "tv" { "tv_results" } else { "movie_results" };
    Ok(value[key_name]
        .as_array()
        .and_then(|arr| arr.first())
        .cloned())
}

async fn search(
    client: &reqwest::Client,
    key: &str,
    title: &str,
    year: Option<&str>,
    media: &str,
) -> Result<Option<Value>, String> {
    let url = if media == "tv" {
        "https://api.themoviedb.org/3/search/tv"
    } else {
        "https://api.themoviedb.org/3/search/movie"
    };
    let mut params: Vec<(&str, &str)> = vec![("query", title), ("language", "zh-CN"), ("page", "1")];
    if let Some(year) = year.filter(|y| !y.is_empty()) {
        if media == "tv" {
            params.push(("first_air_date_year", year));
        } else {
            params.push(("year", year));
        }
    }
    let value = get_json(client, key, url, &params).await?;
    let mut results = value["results"].as_array().cloned().unwrap_or_default();
    if results.is_empty() && year.is_some() {
        params.retain(|(name, _)| *name != "year" && *name != "first_air_date_year");
        let retry = get_json(client, key, url, &params).await?;
        results = retry["results"].as_array().cloned().unwrap_or_default();
    }
    results.sort_by(|a, b| {
        let name_a = a["title"].as_str().or_else(|| a["name"].as_str()).unwrap_or_default();
        let name_b = b["title"].as_str().or_else(|| b["name"].as_str()).unwrap_or_default();
        let exact_a = name_a == title;
        let exact_b = name_b == title;
        exact_b.cmp(&exact_a).then_with(|| {
            let pa = a["popularity"].as_f64().unwrap_or(0.0);
            let pb = b["popularity"].as_f64().unwrap_or(0.0);
            pb.partial_cmp(&pa).unwrap_or(std::cmp::Ordering::Equal)
        })
    });
    Ok(results.into_iter().next())
}

fn mime_of(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(&b"WEBP"[..]) {
        "image/webp"
    } else if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
        "image/png"
    } else {
        "image/jpeg"
    }
}

async fn download(
    state: &AppState,
    client: &reqwest::Client,
    path: &str,
    size: &str,
    kind: &str,
    media: &str,
    id: i64,
) -> Option<String> {
    let cache_key = format!("tmdb:{}:{}:{}", media, id, kind);
    if let Some(hit) = state.image_cache.lock().unwrap().get(&cache_key).cloned() {
        return Some(hit);
    }
    let url = format!("https://image.tmdb.org/t/p/{}{}", size, path);
    let resp = client.get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let bytes = resp.bytes().await.ok()?;
    if bytes.len() < 128 {
        return None;
    }
    let data = format!(
        "data:{};base64,{}",
        mime_of(&bytes),
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    );
    let mut cache = state.image_cache.lock().unwrap();
    if cache.len() > 500 {
        cache.clear();
    }
    cache.insert(cache_key, data.clone());
    Some(data)
}

async fn images_json(
    client: &reqwest::Client,
    key: &str,
    media: &str,
    id: i64,
) -> Option<Value> {
    if id <= 0 {
        return None;
    }
    let url = format!("https://api.themoviedb.org/3/{}/{}/images", media, id);
    get_json(client, key, &url, &[]).await.ok()
}

fn logo_path(images: &Value) -> Option<String> {
    let mut logos: Vec<Value> = images["logos"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|logo| {
            logo["file_path"]
                .as_str()
                .map(|p| p.to_ascii_lowercase().ends_with(".png"))
                .unwrap_or(false)
        })
        .collect();
    // 中文 logo 优先，其次英文，最后无语言；同语言按票数/宽度排序
    logos.sort_by(|a, b| {
        let rank = |item: &Value| match item["iso_639_1"].as_str().unwrap_or("") {
            "zh" => 3,
            "en" => 2,
            "" => 1,
            _ => 0,
        };
        let lang = rank(b).cmp(&rank(a));
        let vote = b["vote_average"]
            .as_f64()
            .unwrap_or(0.0)
            .partial_cmp(&a["vote_average"].as_f64().unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal);
        let width = b["width"].as_i64().unwrap_or(0).cmp(&a["width"].as_i64().unwrap_or(0));
        lang.then(vote).then(width)
    });
    logos
        .first()
        .and_then(|logo| logo["file_path"].as_str())
        .filter(|p| !p.is_empty())
        .map(|p| p.to_string())
}

fn backdrop_paths(images: &Value, limit: usize) -> Vec<String> {
    let mut list: Vec<Value> = images["backdrops"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|item| {
            item["file_path"]
                .as_str()
                .map(|p| !p.is_empty())
                .unwrap_or(false)
        })
        .collect();
    list.sort_by(|a, b| {
        let vote = b["vote_average"]
            .as_f64()
            .unwrap_or(0.0)
            .partial_cmp(&a["vote_average"].as_f64().unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal);
        let width = b["width"].as_i64().unwrap_or(0).cmp(&a["width"].as_i64().unwrap_or(0));
        vote.then(width)
    });
    list.into_iter()
        .take(limit)
        .filter_map(|item| item["file_path"].as_str().map(|path| path.to_string()))
        .collect()
}

pub async fn fetch_artwork(
    state: &AppState,
    key: &str,
    proxy: Option<&str>,
    query: ArtworkQuery,
) -> Result<Value, String> {
    if key.trim().is_empty() {
        return Err("未配置 TMDB API Key".to_string());
    }
    let media = if query.media_type.eq_ignore_ascii_case("tv") {
        "tv"
    } else {
        "movie"
    };
    let client = http(proxy)?;

    let mut found = None;
    if let Some(imdb) = query.imdb_id.as_deref().filter(|s| s.starts_with("tt")) {
        found = find_by_imdb(&client, key, imdb, media).await.ok().flatten();
    }
    if found.is_none() {
        let title = query
            .original_title
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&query.title);
        found = search(&client, key, title, query.year.as_deref(), media).await?;
        if found.is_none() && query.original_title.is_some() && !query.title.trim().is_empty() {
            found = search(&client, key, &query.title, query.year.as_deref(), media).await?;
        }
    }

    let Some(item) = found else {
        return Err("TMDB 未找到匹配条目".to_string());
    };
    let id = item["id"].as_i64().unwrap_or(0);
    let mut artwork = Artwork {
        tmdb_id: if id > 0 { Some(id) } else { None },
        ..Default::default()
    };
    if let Some(path) = item["backdrop_path"].as_str().filter(|p| !p.is_empty()) {
        artwork.backdrop = download(state, &client, path, "original", "backdrop", media, id).await;
    }
    if let Some(path) = item["poster_path"].as_str().filter(|p| !p.is_empty()) {
        artwork.poster = download(state, &client, path, "w780", "poster", media, id).await;
    }
    let main_backdrop = item["backdrop_path"].as_str().unwrap_or_default().to_string();
    if let Some(images) = images_json(&client, key, media, id).await {
        if let Some(path) = logo_path(&images) {
            artwork.logo = download(state, &client, &path, "original", "logo", media, id).await;
        }
        // 额外下载最多 4 张不同背景图，供首页轮播逐张切换。
        for (i, path) in backdrop_paths(&images, 4).iter().enumerate() {
            if path == &main_backdrop {
                continue;
            }
            if let Some(data) = download(
                state,
                &client,
                path,
                "original",
                &format!("backdrop{}", i),
                media,
                id,
            )
            .await
            {
                artwork.backdrops.push(data);
            }
        }
    }
    if artwork.backdrop.is_none() && artwork.poster.is_none() && artwork.logo.is_none() {
        return Err("TMDB 条目没有可用图片".to_string());
    }
    serde_json::to_value(artwork).map_err(|e| format!("序列化 TMDB 结果失败: {}", e))
}

/// 从 TMDB 获取演职人员（电影/剧集通用）。
pub async fn fetch_credits(
    state: &AppState,
    key: &str,
    proxy: Option<&str>,
    query: CreditsQuery,
) -> Result<Value, String> {
    if key.trim().is_empty() {
        return Err("未配置 TMDB API Key".to_string());
    }
    let media = if query.media_type.eq_ignore_ascii_case("tv") {
        "tv"
    } else {
        "movie"
    };
    let client = http(proxy)?;

    let mut found = None;
    if let Some(imdb) = query.imdb_id.as_deref().filter(|s| s.starts_with("tt")) {
        found = find_by_imdb(&client, key, imdb, media).await.ok().flatten();
    }
    if found.is_none() {
        let title = query
            .original_title
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&query.title);
        found = search(&client, key, title, query.year.as_deref(), media).await?;
        if found.is_none() && query.original_title.is_some() && !query.title.trim().is_empty() {
            found = search(&client, key, &query.title, query.year.as_deref(), media).await?;
        }
    }

    let Some(item) = found else {
        return Err("TMDB 未找到匹配条目".to_string());
    };
    let id = item["id"].as_i64().unwrap_or(0);
    if id <= 0 {
        return Err("TMDB 条目 ID 无效".to_string());
    }

    // 剧集用 aggregate_credits 才能拿到全部季的演员（普通 credits 只有主要几个）
    let credits_path = if media == "tv" { "aggregate_credits" } else { "credits" };
    let url = format!(
        "https://api.themoviedb.org/3/{}/{}/{}",
        media, id, credits_path
    );
    let value = get_json(&client, key, &url, &[("language", "zh-CN")]).await?;

    let mut cast = Vec::new();
    for (index, person) in value["cast"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .take(40)
        .enumerate()
    {
        let name = person["name"].as_str().unwrap_or_default();
        if name.is_empty() {
            continue;
        }
        let role = person["character"].as_str().or_else(|| {
            person["roles"]
                .as_array()
                .and_then(|roles| roles.first())
                .and_then(|first| first["character"].as_str())
        })
        .unwrap_or_default();
        let image = match person["profile_path"].as_str().filter(|p| !p.is_empty()) {
            Some(path) => {
                download(
                    state,
                    &client,
                    path,
                    "w185",
                    &format!("cast{}", index),
                    media,
                    id,
                )
                .await
            }
            None => None,
        };
        cast.push(serde_json::json!({
            "name": name,
            "role": role,
            "order": person["order"].as_i64().unwrap_or(index as i64),
            "image": image,
        }));
    }

    let crew_jobs = ["Director", "Writer", "Screenplay", "Producer"];
    let mut crew = Vec::new();
    for (index, person) in value["crew"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .enumerate()
    {
        let job = person["job"].as_str().unwrap_or_default();
        let name = person["name"].as_str().unwrap_or_default();
        if name.is_empty() || !crew_jobs.contains(&job) {
            continue;
        }
        if crew.iter().any(|entry: &Value| {
            entry["name"].as_str() == Some(name) && entry["job"].as_str() == Some(job)
        }) {
            continue;
        }
        let image = match person["profile_path"].as_str().filter(|p| !p.is_empty()) {
            Some(path) => {
                download(
                    state,
                    &client,
                    path,
                    "w185",
                    &format!("crew{}", index),
                    media,
                    id,
                )
                .await
            }
            None => None,
        };
        crew.push(serde_json::json!({
            "name": name,
            "job": job,
            "image": image,
        }));
        if crew.len() >= 12 {
            break;
        }
    }

    if cast.is_empty() && crew.is_empty() {
        return Err("TMDB 没有演职人员信息".to_string());
    }
    Ok(serde_json::json!({ "cast": cast, "crew": crew }))
}

pub async fn test_key(key: &str, proxy: Option<&str>) -> Result<(), String> {    if key.trim().is_empty() {
        return Err("未配置 TMDB API Key".to_string());
    }
    let client = http(proxy)?;
    get_json(
        &client,
        key,
        "https://api.themoviedb.org/3/configuration",
        &[],
    )
    .await?;
    Ok(())
}
