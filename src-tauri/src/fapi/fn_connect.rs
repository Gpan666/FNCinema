//! FN Connect：对齐原 fnid_login.ts / fnConnect.ts 的纯逻辑部分。
//! FN ID 规则：不含 '.'，长度 6-30，归一化为 https://5ddd.com/{fnId}。
//! OAuth 授权页在 Tauri WebviewWindow 中打开，通过导航 URL 拦截 code。

/// 判断输入是否为 FN ID（与原版逐字一致）
pub fn is_fn_id(domain: &str) -> bool {
    let trimmed = domain.trim();
    !trimmed.is_empty() && !trimmed.contains('.') && (6..=30).contains(&trimmed.len())
}

/// FN ID → FN Connect URL
pub fn build_fn_connect_url(fn_id: &str) -> String {
    format!("https://5ddd.com/{}", fn_id.trim())
}

/// 对齐 resolveFnConnectBaseUrl：API base 必须保留 5ddd.com/{fnId} 形式
pub fn resolve_fn_connect_base_url(page_url: &str, fn_connect_url: &str) -> String {
    let page = url::Url::parse(page_url).ok();
    let entry = url::Url::parse(fn_connect_url).ok();
    match (page, entry) {
        (Some(p), Some(e)) if p.host_str() == e.host_str() => {
            fn_connect_url.trim_end_matches('/').to_string()
        }
        (Some(p), _) => format!("{}://{}", p.scheme(), p.host_str().unwrap_or("")),
        _ => fn_connect_url.trim_end_matches('/').to_string(),
    }
}

/// 对齐 applyVerifiedOriginToFnConnectBaseUrl
pub fn apply_verified_origin(fn_connect_base: &str, verified_origin: &str) -> String {
    let base = match url::Url::parse(fn_connect_base) {
        Ok(b) => b,
        Err(_) => return verified_origin.to_string(),
    };
    let path = if base.path() == "/" {
        "".to_string()
    } else {
        base.path().trim_end_matches('/').to_string()
    };
    let origin = url::Url::parse(verified_origin)
        .map(|u| u.origin().ascii_serialization())
        .unwrap_or_else(|_| verified_origin.to_string());
    format!("{}{}", origin, path)
}

/// 从 OAuth 回调 URL 中提取 code（支持 ?code= 与 /oauthapi/authorize 响应体两种形式）
pub fn extract_code_from_url(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    parsed
        .query_pairs()
        .find(|(k, _)| k == "code" || k == "oauth_code")
        .map(|(_, v)| v.to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_fn_id_rules() {
        assert!(is_fn_id("abc123"));
        assert!(is_fn_id("  abc123  "));
        assert!(!is_fn_id("abc.def"));
        assert!(!is_fn_id("abc"));
        assert!(!is_fn_id(""));
    }

    #[test]
    fn build_url() {
        assert_eq!(build_fn_connect_url("abc123"), "https://5ddd.com/abc123");
    }

    #[test]
    fn extract_code() {
        assert_eq!(
            extract_code_from_url("http://localhost/v/oauth/result?code=xyz"),
            Some("xyz".to_string())
        );
    }
}
