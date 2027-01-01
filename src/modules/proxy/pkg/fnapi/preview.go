package fnapi

import (
	"crypto/tls"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// GetPlayPreview 调用飞牛影视服务端预览接口：
// GET /v/api/v1/play/preview?media_guid=...&timestamp=...&w=...
// 返回服务端抽取的 WebP 预览帧。
//
// 官方前端对 /play/preview 忽略 Authx 签名（见 Web 端 ignoreSignature 逻辑），
// 这里只需带登录 token、访问码 Cookie 与 Trim 客户端标识。
func (s *ApiService) GetPlayPreview(mediaGuid string, timestamp float64, width int) ([]byte, string, error) {
	baseURL := strings.TrimRight(s.baseURL, "/")
	q := url.Values{}
	q.Set("media_guid", mediaGuid)
	q.Set("timestamp", strconv.FormatFloat(timestamp, 'f', 0, 64))
	q.Set("w", strconv.Itoa(width))
	reqURL := baseURL + "/v/api/v1/play/preview?" + q.Encode()

	client := &http.Client{
		Timeout: 25 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: s.skipVerify},
		},
	}
	req, err := http.NewRequest(http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Authorization", s.token)
	req.Header.Set("Cookie", ComposeCookieHeader(s.accessCookie))
	req.Header.Set("X-Trim-Client", "web")
	req.Header.Set("X-Trim-Client-Version", "17914")

	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	data, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024+1))
	if err != nil {
		return nil, "", err
	}
	if len(data) > 2*1024*1024 {
		return nil, "", fmt.Errorf("preview response too large")
	}
	if resp.StatusCode != http.StatusOK {
		snippet := string(data)
		if len(snippet) > 200 {
			snippet = snippet[:200]
		}
		return nil, "", fmt.Errorf("preview HTTP %d: %s", resp.StatusCode, strings.TrimSpace(snippet))
	}
	return data, resp.Header.Get("Content-Type"), nil
}
