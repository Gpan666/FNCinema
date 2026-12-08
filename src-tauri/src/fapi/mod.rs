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

/// 兼容两种响应格式：
/// 1) 原版 fn_api 包装后：{success, data, message}
/// 2) 飞牛服务器原始：{code, msg, data}（code==0 视为成功）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct ApiResponse<T> {
    pub success: bool,
    #[serde(default)]
    pub code: i32,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<T>,
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for ApiResponse<T> {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        #[derive(Deserialize)]
        struct Raw<T> {
            #[serde(default)]
            success: Option<bool>,
            #[serde(default)]
            code: Option<i32>,
            #[serde(default)]
            msg: Option<String>,
            #[serde(default, alias = "message")]
            message: Option<String>,
            data: Option<T>,
        }
        let raw = Raw::<T>::deserialize(deserializer)?;
        let code = raw.code.unwrap_or(0);
        // 原始格式用 code==0 判定；包装格式用 success 字段
        let success = raw.success.unwrap_or(code == 0) && code == 0;
        Ok(ApiResponse {
            success,
            code,
            message: raw.message.or(raw.msg).unwrap_or_default(),
            data: raw.data,
        })
    }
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

const API_KEY: &str = "NDzZTVxnRKP8Z0jXg1VAMonaG8akvh";
const API_SECRET: &str = "16CCEB3D-AB42-077D-36A1-F355324E4237";

/// 6 位随机数字，对齐原版 generateRandomDigits(100000, 1000000)
fn random_digits() -> u32 {
    use std::sync::atomic::{AtomicU32, Ordering};
    static SEED: AtomicU32 = AtomicU32::new(0);
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .subsec_nanos();
    let v = t
        ^ SEED.fetch_add(1, Ordering::Relaxed).wrapping_mul(2654435761)
        ^ (std::process::id() << 8);
    100_000 + (v % 900_000)
}

/// 生成原版 request.ts 的 Authx 签名头。
/// signStr = api_key_url_nonce_timestamp_md5(bodyJson)_api_secret
/// GET 时 bodyJson 为空串（原版 data 为 undefined）；POST 时为注入 nonce 后的完整 body。
fn gen_authx(path: &str, body_json: &str) -> String {
    let nonce = format!(
        "{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .subsec_nanos()
            % 900_000
            + 100_000
    );
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let body_md5 = md5::compute(body_json.as_bytes());
    let body_md5_hex = format!("{:x}", body_md5);
    let sign_str = format!(
        "{}_{}_{}_{}_{}_{}",
        API_KEY, path, nonce, timestamp, body_md5_hex, API_SECRET
    );
    let sign = format!("{:x}", md5::compute(sign_str.as_bytes()));
    format!("nonce={}&timestamp={}&sign={}", nonce, timestamp, sign)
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
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { http, cookie }
    }

    fn apply_headers(
        &self,
        builder: reqwest::RequestBuilder,
        token: &str,
        path: &str,
        body_json: &str,
    ) -> reqwest::RequestBuilder {
        let builder = builder
            .header("Authorization", token)
            .header("Authx", gen_authx(path, body_json));
        let cookie = self.cookie.clone().unwrap_or_default();
        // 对齐原版 composeCookieHeader：始终追加 mode=relay
        let full_cookie = if cookie.is_empty() {
            "mode=relay".to_string()
        } else if cookie.to_ascii_lowercase().contains("mode=") {
            cookie
        } else {
            format!("{}; mode=relay", cookie)
        };
        builder.header("Cookie", full_cookie)
    }

    fn url(base: &str, path: &str) -> String {
        format!("{}{}", base.trim_end_matches('/'), path)
    }

    pub async fn login(&self, base: &str, username: &str, password: &str) -> Result<String, String> {
        let path = "/v/api/v1/login";
        // 字段顺序与 JS 对象字面量一致：app_name, username, password, nonce
        let mut body = serde_json::Map::new();
        body.insert("app_name".into(), serde_json::json!("trimemedia-web"));
        body.insert("username".into(), serde_json::json!(username));
        body.insert("password".into(), serde_json::json!(password));
        body.insert("nonce".into(), serde_json::json!(random_digits()));
        let body_json = serde_json::Value::Object(body).to_string();

        let builder = self.apply_headers(self.http.post(Self::url(base, path)), "", path, &body_json);
        let resp = builder
            .header("Content-Type", "application/json")
            .body(body_json)
            .send()
            .await
            .map_err(|e| format!("登录请求失败: {}", e))?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format!("登录失败: HTTP {} {}", status, text));
        }
        let api: ApiResponse<LoginData> = serde_json::from_str(&text)
            .map_err(|e| format!("解析登录响应失败: {} (响应: {})", e, &text[..text.len().min(200)]))?;
        if !api.success {
            return Err(if api.message.is_empty() { "登录失败".to_string() } else { api.message });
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
        // GET 无 body：原版 data 为 undefined，签名用空串
        let builder = self.apply_headers(self.http.get(Self::url(base, path)), token, path, "");
        let resp = builder
            .send()
            .await
            .map_err(|e| format!("GET {} 失败: {}", path, e))?;
        let text = resp.text().await.map_err(|e| format!("读取 {} 响应失败: {}", path, e))?;
        // 非 JSON（HTML 重定向页）按成功空数据处理
        if !text.trim_start().starts_with('{') {
            return Ok(ApiResponse { success: false, code: -1, message: "非 JSON 响应".to_string(), data: None });
        }
        serde_json::from_str(&text)
            .map_err(|e| format!("解析 {} 响应失败: {}", path, e))
    }

    pub async fn post_json<B: Serialize, T: for<'de> Deserialize<'de>>(
        &self,
        base: &str,
        path: &str,
        token: &str,
        body: &B,
    ) -> Result<ApiResponse<T>, String> {
        self.send_json(reqwest::Method::POST, base, path, token, body)
            .await
    }

    pub async fn put_json<B: Serialize, T: for<'de> Deserialize<'de>>(
        &self,
        base: &str,
        path: &str,
        token: &str,
        body: &B,
    ) -> Result<ApiResponse<T>, String> {
        self.send_json(reqwest::Method::PUT, base, path, token, body)
            .await
    }

    pub async fn delete_json<B: Serialize, T: for<'de> Deserialize<'de>>(
        &self,
        base: &str,
        path: &str,
        token: &str,
        body: &B,
    ) -> Result<ApiResponse<T>, String> {
        self.send_json(reqwest::Method::DELETE, base, path, token, body)
            .await
    }

    /// 不带请求体的 DELETE（如删除媒体库）。
    pub async fn delete_no_body<T: for<'de> Deserialize<'de>>(
        &self,
        base: &str,
        path: &str,
        token: &str,
    ) -> Result<ApiResponse<T>, String> {
        let builder = self.apply_headers(self.http.delete(Self::url(base, path)), token, path, "");
        let resp = builder
            .send()
            .await
            .map_err(|e| format!("DELETE {} 失败: {}", path, e))?;
        let text = resp.text().await.map_err(|e| format!("读取 {} 响应失败: {}", path, e))?;
        serde_json::from_str(&text)
            .map_err(|e| format!("解析 {} 响应失败: {}", path, e))
    }

    async fn send_json<B: Serialize, T: for<'de> Deserialize<'de>>(
        &self,
        method: reqwest::Method,
        base: &str,
        path: &str,
        token: &str,
        body: &B,
    ) -> Result<ApiResponse<T>, String> {
        // 注入 nonce（对齐原版 POST/PUT 防重放）
        let mut value = serde_json::to_value(body)
            .map_err(|e| format!("序列化请求体失败: {}", e))?;
        if let Some(obj) = value.as_object_mut() {
            obj.insert("nonce".into(), serde_json::json!(random_digits()));
        }
        let body_json = value.to_string();
        let builder = self.apply_headers(
            self.http.request(method.clone(), Self::url(base, path)),
            token,
            path,
            &body_json,
        );
        let resp = builder
            .header("Content-Type", "application/json")
            .body(body_json)
            .send()
            .await
            .map_err(|e| format!("{} {} 失败: {}", method, path, e))?;
        let text = resp.text().await.map_err(|e| format!("读取 {} 响应失败: {}", path, e))?;
        serde_json::from_str(&text)
            .map_err(|e| format!("解析 {} 响应失败: {}", path, e))
    }

    /// 带查询参数的 GET。
    /// 官方 Web UI 的签名对 GET 使用「按键名排序后的原始键值串」作为 body 摘要，
    /// 因此这里单独实现，避免搜索接口返回 invalid sign。
    pub async fn get_json_query<T: for<'de> Deserialize<'de>>(
        &self,
        base: &str,
        path: &str,
        token: &str,
        query: &[(&str, &str)],
    ) -> Result<ApiResponse<T>, String> {
        let mut pairs: Vec<(String, String)> = query
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        pairs.sort_by(|a, b| a.0.cmp(&b.0));
        let sign_body = pairs
            .iter()
            .map(|(k, v)| format!("{}={}", k, v))
            .collect::<Vec<_>>()
            .join("&");
        let query_string = {
            let mut serializer = url::form_urlencoded::Serializer::new(String::new());
            for (k, v) in &pairs {
                serializer.append_pair(k, v);
            }
            serializer.finish()
        };
        let full_path = if query_string.is_empty() {
            path.to_string()
        } else {
            format!("{}?{}", path, query_string)
        };

        let builder = self.apply_headers(
            self.http.get(Self::url(base, &full_path)),
            token,
            path,
            &sign_body,
        );
        let resp = builder
            .send()
            .await
            .map_err(|e| format!("GET {} 失败: {}", path, e))?;
        let text = resp.text().await.map_err(|e| format!("读取 {} 响应失败: {}", path, e))?;
        if !text.trim_start().starts_with('{') {
            return Ok(ApiResponse {
                success: false,
                code: -1,
                message: "非 JSON 响应".to_string(),
                data: None,
            });
        }
        serde_json::from_str(&text)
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
        // 从完整 URL 提取 path 用于签名
        let path = url::Url::parse(url)
            .map(|u| u.path().to_string())
            .unwrap_or_else(|_| "/".to_string());
        let builder = self.apply_headers(self.http.get(url), token, &path, "");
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

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn real_nas_authx_roundtrip() {
        // 设置 FNTV_TEST_NAS 环境变量后，用真实 NAS 验证签名 + code 响应解析
        let Ok(base) = std::env::var("FNTV_TEST_NAS") else {
            eprintln!("跳过：未设置 FNTV_TEST_NAS");
            return;
        };
        let client = FnClient::new();
        match client
            .get_json::<serde_json::Value>(&base, "/v/api/v1/sys/config", "")
            .await
        {
            Ok(resp) => {
                assert!(resp.success, "签名失败: {:?}", resp);
                assert_eq!(resp.code, 0);
                let data = resp.data.expect("缺少 data");
                println!("OK: {:?}", data["server_name"]);
            }
            Err(e) => panic!("请求失败: {}", e),
        }
    }
}
