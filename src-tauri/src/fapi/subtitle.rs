//! 字幕下载：对齐原 api.ts getSubtitle / downloadSubtitle。
//! 1) GET /v/api/v1/stream/list/{itemGuid} 取 external 字幕流
//! 2) GET /v/api/v1/subtitle/dl/{id} 下载到临时目录
//! 3) 返回本地路径列表，交给 MPV addSubtitles

use super::{ApiResponse, FnClient};
use std::path::PathBuf;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct Subtitle {
    pub id: String,
    pub format: String,
    pub name: String,
}

pub struct SubtitleManager {
    dir: PathBuf,
}

impl SubtitleManager {
    pub fn new() -> Self {
        let dir = std::env::temp_dir().join("fntv-subtitles");
        let _ = std::fs::create_dir_all(&dir);
        Self { dir }
    }

    /// 获取外置字幕列表
    pub async fn list(
        &self,
        client: &FnClient,
        base: &str,
        token: &str,
        item_guid: &str,
    ) -> Result<Vec<Subtitle>, String> {
        let resp: ApiResponse<serde_json::Value> = client
            .get_json(base, &format!("/v/api/v1/stream/list/{}", item_guid), token)
            .await?;
        if !resp.success {
            return Ok(Vec::new());
        }
        let streams = resp.data
            .as_ref()
            .and_then(|d| d.get("subtitle_streams"))
            .and_then(|s| s.as_array())
            .cloned()
            .unwrap_or_default();

        Ok(streams
            .into_iter()
            .filter(|s| s.get("is_external").and_then(|v| v.as_bool()).unwrap_or(false))
            .filter_map(|s| {
                Some(Subtitle {
                    id: s.get("guid")?.as_str()?.to_string(),
                    format: s.get("format").and_then(|v| v.as_str()).unwrap_or("srt").to_string(),
                    name: s.get("title").and_then(|v| v.as_str()).unwrap_or("subtitle").to_string(),
                })
            })
            .collect())
    }

    /// 下载全部字幕，返回本地文件路径
    pub async fn download(
        &self,
        client: &FnClient,
        base: &str,
        token: &str,
        subs: &[Subtitle],
    ) -> Vec<String> {
        let mut paths = Vec::new();
        for sub in subs {
            let url = format!("{}/v/api/v1/subtitle/dl/{}", base.trim_end_matches('/'), sub.id);
            let result = client
                .http_get_raw(&url, token)
                .await
                .and_then(|bytes| {
                    let safe_name = sanitize_filename(&sub.name);
                    let path = self.dir.join(format!("{}@{}.{}", safe_name, sub.id, sub.format));
                    std::fs::write(&path, bytes)
                        .map_err(|e| format!("写入字幕失败: {}", e))?;
                    Ok(path.to_string_lossy().to_string())
                });
            match result {
                Ok(p) => paths.push(p),
                Err(e) => tracing::warn!("下载字幕 {} 失败: {}", sub.id, e),
            }
        }
        paths
    }

    /// 清理超过 100MB 的字幕目录（对齐原 cleanupSubtitleDirectory）
    pub fn cleanup_if_needed(&self) {
        let Ok(entries) = std::fs::read_dir(&self.dir) else { return };
        let total: u64 = entries
            .filter_map(|e| e.ok())
            .filter_map(|e| e.metadata().ok())
            .filter(|m| m.is_file())
            .map(|m| m.len())
            .sum();
        if total > 100 * 1024 * 1024 {
            let _ = std::fs::remove_dir_all(&self.dir);
            let _ = std::fs::create_dir_all(&self.dir);
        }
    }
}

fn sanitize_filename(name: &str) -> String {
    name.chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect()
}
