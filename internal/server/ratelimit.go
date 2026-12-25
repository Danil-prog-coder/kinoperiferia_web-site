package server

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// rateLimiter — счётчик запросов на клиента в скользящем окне. Хранится в
// памяти: заявок с сайта немного, отдельное хранилище под них избыточно.
type rateLimiter struct {
	mu     sync.Mutex
	hits   map[string][]time.Time
	limit  int
	window time.Duration
	now    func() time.Time
}

func newRateLimiter(limit int, window time.Duration) *rateLimiter {
	return &rateLimiter{
		hits:   map[string][]time.Time{},
		limit:  limit,
		window: window,
		now:    time.Now,
	}
}

// allow разрешает запрос и учитывает его, если лимит ещё не исчерпан.
func (l *rateLimiter) allow(key string) bool {
	if l == nil || l.limit <= 0 {
		return true
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.now()
	cutoff := now.Add(-l.window)

	// Карта растёт на каждом новом адресе, поэтому её нужно чистить. Полный
	// обход на каждом запросе стоил бы O(числа адресов), так что подметаем
	// только когда накопилось заметно много ключей.
	if len(l.hits) > sweepThreshold {
		for k, times := range l.hits {
			if kept := prune(times, cutoff); len(kept) == 0 {
				delete(l.hits, k)
			} else {
				l.hits[k] = kept
			}
		}
	}

	times := prune(l.hits[key], cutoff)
	if len(times) >= l.limit {
		l.hits[key] = times
		return false
	}
	l.hits[key] = append(times, now)
	return true
}

// sweepThreshold — с какого числа отслеживаемых адресов включается уборка.
const sweepThreshold = 256

// prune оставляет только отметки внутри окна. Результат пишется поверх
// исходного среза: новые отметки всегда добавляются в хвост, поэтому
// переиспользование памяти безопасно.
func prune(times []time.Time, cutoff time.Time) []time.Time {
	kept := times[:0]
	for _, t := range times {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	return kept
}

// ParseTrustedProxies разбирает список адресов и подсетей доверенных прокси
// через запятую: "127.0.0.1, 172.16.0.0/12".
func ParseTrustedProxies(raw string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, item := range strings.Split(raw, ",") {
		if item = strings.TrimSpace(item); item == "" {
			continue
		}
		if p, err := netip.ParsePrefix(item); err == nil {
			out = append(out, p.Masked())
			continue
		}
		a, err := netip.ParseAddr(item)
		if err != nil {
			return nil, fmt.Errorf("доверенный прокси %q: нужен IP или подсеть", item)
		}
		out = append(out, netip.PrefixFrom(a, a.BitLen()))
	}
	return out, nil
}

func isTrusted(a netip.Addr, trusted []netip.Prefix) bool {
	for _, p := range trusted {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

// clientIP определяет адрес клиента. X-Forwarded-For читается, только если
// соединение пришло от доверенного прокси, и справа налево: каждый прокси
// дописывает адрес в конец, а начало списка клиент может прислать любым.
func clientIP(r *http.Request, trusted []netip.Prefix) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	addr = addr.Unmap()
	if isTrusted(addr, trusted) {
		hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
		for i := len(hops) - 1; i >= 0; i-- {
			hop, err := netip.ParseAddr(strings.TrimSpace(hops[i]))
			if err != nil {
				break
			}
			addr = hop.Unmap()
			if !isTrusted(addr, trusted) {
				break
			}
		}
	}
	// Одному абоненту IPv6 обычно выдают целую /64 — считаем её одним клиентом.
	if addr.Is6() {
		if p, err := addr.WithZone("").Prefix(64); err == nil {
			return p.String()
		}
	}
	return addr.String()
}
