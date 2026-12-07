//! 访问码会话验证：对齐原 src/main/common/accessCodeSession.ts。
//! GET /access_code_verify，带 base64(x-access-code) 头；
//! 最多 5 次重定向，拒绝跨主机 / https→http 降级；
//! 从响应收集 Cookie（排除 mode / Trim-MC-token），注册到 AccessGrants。

use super::access_grant::AccessGrants;
use base64::Engine;
use std::time::Duration;

const MAX_REDIRECTS: usize = 5;
const EXCLUDED_COOKIES: [&str; 2] = ["mode", "trim-mc-token"];

#[derive(Debug)]
pub enum AccessCodeError {
    Rejected(String),
    Network(String),
}

impl AccessCodeError {
    pub fn message(&self) -> String {
        match self {
            AccessCodeError::Rejected(m) | AccessCodeError::Network(m) => m.clone(),
        }
    }
}

pub struct AccessCodeSession {
    http: reqwest::Client,
    grants: std::sync::Arc<AccessGrants>,
}

impl AccessCodeSession {
    pub fn new(grants: std::sync::Arc<AccessGrants>) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .danger_accept_invalid_certs(true)
            .cookie_store(true)
            .redirect(reqwest::redirect::Policy::none()) // 手动处理重定向以校验目标
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { http, grants }
    }

    /// 返回 (规范化后的 baseUrl, cookie)；无访问码时 cookie 为空
    pub async fn establish(
        &self,
        base_url: &str,
        access_code: &str,
    ) -> Result<(String, String), AccessCodeError> {
        let initial = parse_base_url(base_url)?;
        self.grants.clear(); // 单次活跃登录，丢弃历史 grant

        let code = access_code.trim();
        if code.is_empty() {
            return Ok((initial, String::new()));
        }

        let encoded = base64::engine::general_purpose::STANDARD.encode(code.as_bytes());
        let verification_url = format!("{}/access_code_verify", initial.trim_end_matches('/'));

        let (final_url, response, set_cookies) = self
            .request_with_redirect_check(&verification_url, &encoded)
            .await?;

        let status = response.status().as_u16();
        if [401, 403, 429].contains(&status) {
            return Err(AccessCodeError::Rejected("访问码错误".to_string()));
        }
        if !(200..300).contains(&status) {
            return Err(AccessCodeError::Network(format!(
                "访问码验证服务返回 HTTP {}",
                status
            )));
        }

        // 从响应 Set-Cookie 收集目标 origin 的 Cookie（排除 mode / Trim-MC-token）
        let cookie = serialize_cookies(&set_cookies);
        if cookie.is_empty() {
            return Err(AccessCodeError::Network(
                "访问码验证成功但未建立网关会话".to_string(),
            ));
        }
        let origin = normalize_origin(&final_url)
            .ok_or_else(|| AccessCodeError::Network("验证结果地址无效".to_string()))?;
        self.grants
            .set(&origin, &cookie)
            .map_err(AccessCodeError::Network)?;
        Ok((origin, cookie))
    }

    async fn request_with_redirect_check(
        &self,
        url: &str,
        encoded_code: &str,
    ) -> Result<(String, reqwest::Response, Vec<String>), AccessCodeError> {
        let mut current = url.to_string();
        let mut cookies: Vec<String> = Vec::new();
        for _ in 0..=MAX_REDIRECTS {
            let resp = self
                .http
                .get(&current)
                .header("x-access-code", encoded_code)
                .header("x-access-source", "web")
                .send()
                .await
                .map_err(|e| AccessCodeError::Network(format!("无法连接访问码验证服务: {}", e)))?;

            // 收集每一跳的 Set-Cookie
            for value in resp.headers().get_all(reqwest::header::SET_COOKIE).iter() {
                if let Ok(s) = value.to_str() {
                    cookies.push(s.to_string());
                }
            }

            if resp.status().is_redirection() {
                if let Some(location) = resp.headers().get(reqwest::header::LOCATION) {
                    let next = location
                        .to_str()
                        .map_err(|_| AccessCodeError::Network("重定向地址无效".to_string()))?;
                    current = resolve_redirect(&current, next)?;
                    continue;
                }
            }
            return Ok((current, resp, cookies));
        }
        Err(AccessCodeError::Network("访问码验证重定向次数过多".to_string()))
    }
}

/// 从 Set-Cookie 头序列提取 `name=value`，排除 mode / Trim-MC-token，按名排序去重
fn serialize_cookies(set_cookies: &[String]) -> String {
    let mut pairs: Vec<(String, String)> = Vec::new();
    let mut names: std::collections::HashSet<String> = std::collections::HashSet::new();
    for header in set_cookies {
        let first = header.split(';').next().unwrap_or("");
        let (name, value) = match first.split_once('=') {
            Some(p) => p,
            None => continue,
        };
        let name = name.trim();
        let lower = name.to_ascii_lowercase();
        if EXCLUDED_COOKIES.contains(&lower.as_str()) || names.contains(&lower) || name.is_empty() {
            continue;
        }
        names.insert(lower);
        pairs.push((name.to_string(), value.trim().to_string()));
    }
    pairs.sort_by(|a, b| a.0.cmp(&b.0));
    pairs
        .into_iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("; ")
}

fn parse_base_url(value: &str) -> Result<String, AccessCodeError> {
    let origin = normalize_origin(value)
        .ok_or_else(|| AccessCodeError::Network("访问码验证地址无效".to_string()))?;
    Ok(origin)
}

fn normalize_origin(value: &str) -> Option<String> {
    let (scheme, rest) = value.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let authority = rest.split('/').next()?;
    if authority.is_empty() {
        return None;
    }
    Some(format!("{}://{}", scheme, authority))
}

/// 拒绝跨主机与 https→http 降级，与 TS 原版一致
fn resolve_redirect(source: &str, target: &str) -> Result<String, AccessCodeError> {
    let source_origin = normalize_origin(source)
        .ok_or_else(|| AccessCodeError::Network("重定向源地址无效".to_string()))?;
    // 相对路径重定向保留源 origin（对齐 new URL(target, source)）
    let resolved = if target.starts_with("http://") || target.starts_with("https://") {
        normalize_origin(target)
    } else if target.starts_with('/') {
        Some(source_origin.clone())
    } else {
        normalize_origin(&format!("{}/{}", source_origin, target.trim_start_matches('/')))
    }
    .ok_or_else(|| AccessCodeError::Network("重定向目标地址无效".to_string()))?;

    let source_host = host_of(&source_origin);
    let target_host = host_of(&resolved);
    let secure_transition = !(source_origin.starts_with("https://") && resolved.starts_with("http://"));
    if source_host != target_host || !secure_transition {
        return Err(AccessCodeError::Network(
            "访问码验证拒绝跨主机或不安全重定向".to_string(),
        ));
    }
    Ok(resolved)
}

fn host_of(origin: &str) -> &str {
    origin.split("://").nth(1).unwrap_or(origin)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_cross_host_redirect() {
        assert!(resolve_redirect("https://a.com/x", "https://b.com/y").is_err());
    }

    #[test]
    fn rejects_downgrade() {
        assert!(resolve_redirect("https://a.com/x", "http://a.com/y").is_err());
    }

    #[test]
    fn accepts_same_host() {
        assert_eq!(
            resolve_redirect("https://a.com/x", "/v").unwrap(),
            "https://a.com"
        );
    }
}
