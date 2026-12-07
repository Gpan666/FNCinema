//! 飞牛影视 API 客户端。端点与原 src/modules/fn_api/api.ts 一一对应：
//!   POST /v/api/v1/login         登录
//!   GET  /v/api/v1/user/info     用户信息
//!   POST /v/api/v1/item/list     媒体库列表（增删改查入口）
//!   POST /v/api/v1/play/info     播放信息
//!   POST /v/api/v1/play/record   进度回传
//! 鉴权头：Authorization: <token>，访问码 Cookie 经 AccessGrants 注入。

pub mod access_code;
pub mod access_grant;
pub mod fn_connect;
pub mod subtitle;

pub use access_code::{AccessCodeError, AccessCodeSession};
pub use access_grant::AccessGrants;
pub use subtitle::{Subtitle, SubtitleManager};

use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct ApiResponse<T> {
    #[serde(default)]
    pub success: bool,
    #[serde(default)]
    pub code: i32,
    #[serde(default)]
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<T>,
}

#[derive(Debug, Serialize)]
struct LoginBody<'a> {
    app_name: &'static str,
    username: &'a str,
    password: &'a str,
}

#[derive(Debug, Serialize)]
struct ItemListBody<'a> {
    parent_guid: &'a str,
    exclude_folder: i32,
    sort_column: &'a str,
    sort_type: &'a str,
}

#[derive(Debug, Deserialize)]
pub struct LoginData {
    pub token: String,
}

pub struct FnClient {
    http: reqwest::Client,
    /// 访问码网关 Cookie（来自 AccessGrants），注入到每个请求的 Cookie 头
    cookie: Option<String>,
}

impl FnClient {
    pub fn new() -> Self {
        Self::with_cookie(None)
    }

    pub fn with_cookie(cookie: Option<String>) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .danger_accept_invalid_certs(true) // 自签名 NAS；生产应在用户确认后按 host 放行
            .cookie_store(true)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { http, cookie }
    }

    fn apply_headers(&self, builder: reqwest::RequestBuilder, token: &str) -> reqwest::RequestBuilder {
        let builder = builder.header("Authorization", token);
        match &self.cookie {
            Some(c) if !c.is_empty() => builder.header("Cookie", c),
            _ => builder,
        }
    }

    fn url(base: &str, path: &str) -> String {
        format!("{}{}", base.trim_end_matches('/'), path)
    }

    pub async fn login(&self, base: &str, username: &str, password: &str) -> Result<String, String> {
        let body = LoginBody {
            app_name: "trimemedia-web",
            username,
            password,
        };
        let resp = self
            .http
            .post(Self::url(base, "/v/api/v1/login"))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("登录请求失败: {}", e))?;

        let api: ApiResponse<LoginData> = resp
            .json()
            .await
            .map_err(|e| format!("解析登录响应失败: {}", e))?;
        if !api.success {
            return Err(api.message);
        }
        api.data
            .map(|d| d.token)
            .ok_or_else(|| "登录响应缺少 token".to_string())
    }

    pub async fn get_json<T: for<'de> Deserialize<'de>>(
        &self,
        base: &str,
        path: &str,
        token: &str,
    ) -> Result<ApiResponse<T>, String> {
        let builder = self.apply_headers(self.http.get(Self::url(base, path)), token);
        let resp = builder
            .send()
            .await
            .map_err(|e| format!("GET {} 失败: {}", path, e))?;
        resp.json()
            .await
            .map_err(|e| format!("解析 {} 响应失败: {}", path, e))
    }

    pub async fn post_json<B: Serialize, T: for<'de> Deserialize<'de>>(
        &self,
        base: &str,
        path: &str,
        token: &str,
        body: &B,
    ) -> Result<ApiResponse<T>, String> {
        let builder = self.apply_headers(self.http.post(Self::url(base, path)), token);
        let resp = builder
            .json(body)
            .send()
            .await
            .map_err(|e| format!("POST {} 失败: {}", path, e))?;
        resp.json()
            .await
            .map_err(|e| format!("解析 {} 响应失败: {}", path, e))
    }

    pub async fn list_items(
        &self,
        base: &str,
        token: &str,
        parent_guid: &str,
        sort_column: &str,
        sort_type: &str,
    ) -> Result<serde_json::Value, String> {
        let body = ItemListBody {
            parent_guid,
            exclude_folder: 0,
            sort_column,
            sort_type,
        };
        let resp: ApiResponse<serde_json::Value> = self
            .post_json(base, "/v/api/v1/item/list", token, &body)
            .await?;
        if !resp.success {
            return Err(resp.message);
        }
        Ok(resp.data.unwrap_or(serde_json::Value::Null))
    }

    /// 原始 GET，返回字节（字幕下载用）
    pub async fn http_get_raw(&self, url: &str, token: &str) -> Result<Vec<u8>, String> {
        let builder = self.apply_headers(self.http.get(url), token);
        let resp = builder
            .send()
            .await
            .map_err(|e| format!("下载请求失败: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("下载失败: HTTP {}", resp.status()));
        }
        resp.bytes()
            .await
            .map(|b| b.to_vec())
            .map_err(|e| format!("读取下载内容失败: {}", e))
    }

    /// OAuth 授权码换取 token（FN Connect），对齐 /v/api/v1/auth
    pub async fn auth(&self, base: &str, code: &str) -> Result<String, String> {
        let body = serde_json::json!({ "source": "Trim-NAS", "code": code });
        let resp: ApiResponse<LoginData> = self.post_json(base, "/v/api/v1/auth", "", &body).await?;
        if !resp.success {
            return Err(resp.message);
        }
        resp.data
            .map(|d| d.token)
            .ok_or_else(|| "授权码换取 token 失败".to_string())
    }

    /// 从播放信息提取跳过片头片尾（对齐 Go 代理 skipinfo.go）
    pub async fn get_skip_info(&self, base: &str, token: &str, item_guid: &str) -> Result<(i64, i64), String> {
        let body = serde_json::json!({ "item_guid": item_guid });
        let resp: ApiResponse<serde_json::Value> = self
            .post_json(base, "/v/api/v1/play/info", token, &body)
            .await?;
        if !resp.success {
            return Err(resp.message);
        }
        let info = resp.data.unwrap_or(serde_json::Value::Null);
        let config = &info["play_config"];
        let skip_start = config["skip_opening"].as_i64().unwrap_or(0);
        let skip_end = config["skip_ending"].as_i64().unwrap_or(0);
        Ok((skip_start, skip_end))
    }

    /// 设置跳过片头片尾（写回父级项目）
    pub async fn set_skip_info(
        &self,
        base: &str,
        token: &str,
        parent_guid: &str,
        skip_start: i64,
        skip_end: i64,
    ) -> Result<(), String> {
        let body = serde_json::json!({
            "guid": parent_guid,
            "skip_opening": skip_start,
            "skip_ending": skip_end,
        });
        let resp: ApiResponse<serde_json::Value> = self
            .post_json(base, "/v/api/v1/item/update", token, &body)
            .await?;
        if !resp.success {
            return Err(resp.message);
        }
        Ok(())
    }
}
