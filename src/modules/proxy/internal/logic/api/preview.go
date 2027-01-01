package api

import (
	"bytes"
	"image"
	"image/color"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"proxy/pkg/fnapi"
	"proxy/pkg/logger"

	"github.com/gin-gonic/gin"
	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/webp"
)

const (
	previewOutW = 320
	previewOutH = 180
	previewMax  = 128
)

type previewCacheEntry struct {
	data []byte
	at   time.Time
}

var (
	previewCacheMu sync.Mutex
	previewCache   = make(map[string]previewCacheEntry)
)

func previewCacheGet(key string) ([]byte, bool) {
	previewCacheMu.Lock()
	defer previewCacheMu.Unlock()
	entry, ok := previewCache[key]
	if !ok {
		return nil, false
	}
	return entry.data, true
}

func previewCacheSet(key string, data []byte) {
	previewCacheMu.Lock()
	defer previewCacheMu.Unlock()
	if len(previewCache) >= previewMax {
		var oldestKey string
		var oldest time.Time
		for k, entry := range previewCache {
			if oldestKey == "" || entry.at.Before(oldest) {
				oldestKey = k
				oldest = entry.at
			}
		}
		if oldestKey != "" {
			delete(previewCache, oldestKey)
		}
	}
	previewCache[key] = previewCacheEntry{data: data, at: time.Now()}
}

// fitBGRA 将服务端返回的帧按比例缩放到 320x180 并居中留黑边，输出 BGRA 原始像素。
func fitBGRA(src image.Image, outW, outH int) []byte {
	dst := image.NewRGBA(image.Rect(0, 0, outW, outH))
	xdraw.Draw(dst, dst.Bounds(), image.NewUniform(color.RGBA{0, 0, 0, 255}), image.Point{}, xdraw.Src)

	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	if sw > 0 && sh > 0 {
		scale := math.Min(float64(outW)/float64(sw), float64(outH)/float64(sh))
		dw := int(math.Round(float64(sw) * scale))
		dh := int(math.Round(float64(sh) * scale))
		if dw < 1 {
			dw = 1
		}
		if dh < 1 {
			dh = 1
		}
		x0 := (outW - dw) / 2
		y0 := (outH - dh) / 2
		xdraw.BiLinear.Scale(dst, image.Rect(x0, y0, x0+dw, y0+dh), src, b, xdraw.Src, nil)
	}

	out := make([]byte, outW*outH*4)
	for y := 0; y < outH; y++ {
		row := dst.Pix[y*dst.Stride:]
		for x := 0; x < outW; x++ {
			i := x * 4
			j := (y*outW + x) * 4
			out[j] = row[i+2]   // B
			out[j+1] = row[i+1] // G
			out[j+2] = row[i]   // R
			out[j+3] = 255      // A
		}
	}
	return out
}

// PreviewHandler 将服务端 /play/preview 的 WebP 预览帧转换为 MPV overlay 可直接读取的 BGRA。
func PreviewHandler(c *gin.Context, sessions *PlaybackSessionStore) {
	itemGuid := c.Param("itemGuid")
	sessionId := c.Query("session")
	if itemGuid == "" || sessionId == "" {
		c.JSON(400, gin.H{"error": "missing required parameters"})
		return
	}
	timestamp, err := strconv.ParseFloat(c.Query("timestamp"), 64)
	if err != nil || math.IsNaN(timestamp) || math.IsInf(timestamp, 0) {
		c.JSON(400, gin.H{"error": "invalid timestamp"})
		return
	}
	if timestamp < 0 {
		timestamp = 0
	}
	width, err := strconv.Atoi(c.DefaultQuery("w", strconv.Itoa(previewOutW)))
	if err != nil || width < 64 {
		width = previewOutW
	}
	if width > 640 {
		width = 640
	}
	sourceIndex := 0
	if raw := c.Query("sourceIndex"); raw != "" {
		if v, e := strconv.Atoi(raw); e == nil && v >= 0 {
			sourceIndex = v
		}
	}

	session, err := sessions.Resolve(sessionId, itemGuid)
	if err != nil {
		c.JSON(401, gin.H{"error": "Invalid playback session"})
		return
	}
	fnApi := fnapi.NewApiService(session.Domain, session.Token, session.SkipVerify, session.AccessCookie)
	resp, err := fnApi.GetStreamListCached(itemGuid)
	if err != nil || !resp.Success || len(resp.Data.VideoStreams) == 0 {
		logger.Errorf("预览：获取流信息失败 item=%s err=%v", itemGuid, err)
		c.JSON(502, gin.H{"error": "Failed to get stream info"})
		return
	}
	streams := resp.Data.VideoStreams
	if sourceIndex >= len(streams) {
		sourceIndex = 0
	}
	mediaGuid := streams[sourceIndex].MediaGUID

	// 同一时间点（官方前端按 4 秒桶请求）缓存解码后的 BGRA，重复悬停零延迟。
	cacheKey := itemGuid + "|" + mediaGuid + "|" + strconv.FormatFloat(timestamp, 'f', 0, 64) + "|" + strconv.Itoa(width)
	if cached, ok := previewCacheGet(cacheKey); ok {
		c.Header("Content-Type", "application/octet-stream")
		c.Header("Content-Length", strconv.Itoa(len(cached)))
		c.Header("X-Preview-Width", strconv.Itoa(previewOutW))
		c.Header("X-Preview-Height", strconv.Itoa(previewOutH))
		c.Header("X-Preview-Cache", "hit")
		c.Data(200, "application/octet-stream", cached)
		return
	}

	data, contentType, err := fnApi.GetPlayPreview(mediaGuid, timestamp, width)
	if err != nil {
		logger.Warnf("预览：服务端生成失败 item=%s media=%s ts=%.0f err=%v", itemGuid, mediaGuid, timestamp, err)
		c.JSON(502, gin.H{"error": "Preview unavailable"})
		return
	}
	if len(data) < 12 || !bytes.Equal(data[:4], []byte("RIFF")) || !bytes.Equal(data[8:12], []byte("WEBP")) {
		logger.Warnf("预览：返回内容不是 WebP item=%s contentType=%s len=%d", itemGuid, contentType, len(data))
		c.JSON(502, gin.H{"error": "Invalid preview image"})
		return
	}
	img, err := webp.Decode(bytes.NewReader(data))
	if err != nil {
		logger.Warnf("预览：WebP 解码失败 item=%s err=%v", itemGuid, err)
		c.JSON(502, gin.H{"error": "Preview decode failed"})
		return
	}
	bgra := fitBGRA(img, previewOutW, previewOutH)
	previewCacheSet(cacheKey, bgra)

	c.Header("Content-Type", "application/octet-stream")
	c.Header("Content-Length", strconv.Itoa(len(bgra)))
	c.Header("X-Preview-Width", strconv.Itoa(previewOutW))
	c.Header("X-Preview-Height", strconv.Itoa(previewOutH))
	c.Header("X-Preview-Cache", "miss")
	c.Data(200, "application/octet-stream", bgra)
}

// isPreviewContentType 保留给测试/排障使用，确保只接受官方 WebP 预览。
func isPreviewContentType(contentType string) bool {
	return strings.Contains(strings.ToLower(contentType), "webp")
}
