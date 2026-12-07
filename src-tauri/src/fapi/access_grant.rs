//! 访问码 Cookie 管理：对齐原 src/modules/fn_api/accessGrant.ts。
//! 按 origin 隔离 grant，构造 API 请求的 Cookie 头（排除 mode，末尾追加 mode=relay）。

use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Default)]
pub struct AccessGrants {
    grants: Mutex<HashMap<String, String>>,
}

impl AccessGrants {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn clear(&self) {
        self.grants.lock().unwrap().clear();
    }

    pub fn set(&self, origin: &str, cookie: &str) -> Result<(), String> {
        let key = normalize_origin(origin).ok_or_else(|| "无效的访问码会话地址".to_string())?;
        let mut map = self.grants.lock().unwrap();
        if cookie.is_empty() {
            map.remove(&key);
        } else {
            map.insert(key, cookie.to_string());
        }
        Ok(())
    }

    pub fn get(&self, origin: &str) -> String {
        let key = match normalize_origin(origin) {
            Some(k) => k,
            None => return String::new(),
        };
        self.grants
            .lock()
            .unwrap()
            .get(&key)
            .cloned()
            .unwrap_or_default()
    }

    /// 合并多个 Cookie 值，去重（忽略 mode），末尾强制 mode=relay
    pub fn compose(values: &[&str]) -> String {
        let mut parts: Vec<String> = Vec::new();
        let mut names: std::collections::HashSet<String> = std::collections::HashSet::new();
        for value in values {
            for raw in value.split(';') {
                let part = raw.trim();
                let sep = match part.find('=') {
                    Some(i) if i > 0 => i,
                    _ => continue,
                };
                let name = part[..sep].trim();
                let lower = name.to_ascii_lowercase();
                if name.is_empty() || lower == "mode" || names.contains(&lower) {
                    continue;
                }
                names.insert(lower);
                parts.push(format!("{}={}", name, part[sep + 1..].trim()));
            }
        }
        parts.push("mode=relay".to_string());
        parts.join("; ")
    }
}

fn normalize_origin(value: &str) -> Option<String> {
    // 轻量解析：只需 scheme + host + port，不引入额外依赖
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compose_dedups_and_forces_mode_relay() {
        let s = AccessGrants::compose(&["a=1; mode=direct; b=2", "a=9; c=3"]);
        assert_eq!(s, "a=1; b=2; c=3; mode=relay");
    }

    #[test]
    fn normalize_origin_strips_path() {
        assert_eq!(
            normalize_origin("https://example.com:8080/v/page"),
            Some("https://example.com:8080".to_string())
        );
        assert_eq!(normalize_origin("ftp://example.com"), None);
    }
}
