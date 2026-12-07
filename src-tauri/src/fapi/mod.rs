//! 飞牛影视 API 客户端。端点与原 src/modules/fn_api/api.ts 一一对应：
//!   POST /v/api/v1/login         登录
//!   GET  /v/api/v1/user/info     用户信息
//!   POST /v/api/v1/item/list     媒体库列表（增删改查入口）
//!   POST /v/api/v1/play/info     播放信息
//!   POST /v/api/v1/play/record   进度回传
//! 鉴权头：Authorization: <token>，Cookie 由 Go 代理接管，Rust 侧只保存 token。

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
}

impl FnClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .danger_accept_invalid_certs(true) // 自签名 NAS；生产应在用户确认后按 host 放行
            .cookie_store(true)
            .build()
            .expect("构建 HTTP 客户端失败");
        Self { http }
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
        let resp = self
            .http
            .get(Self::url(base, path))
            .header("Authorization", token)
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
        let resp = self
            .http
            .post(Self::url(base, path))
            .header("Authorization", token)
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
}
