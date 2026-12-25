// Package orders принимает заявки с сайта: проверяет поля, пишет их в
// JSONL-файл и, если настроен бот, отправляет уведомление в Telegram.
package orders

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
	"unicode/utf8"
)

// Order — заявка, отправленная с сайта.
type Order struct {
	ID        string    `json:"id"`
	CreatedAt time.Time `json:"createdAt"`
	Name      string    `json:"name"`
	Contact   string    `json:"contact"`
	Product   string    `json:"product"` // slug изделия — заявка на одну позицию без корзины
	Message   string    `json:"message"`
	// Items — корзина: несколько изделий с исполнением и количеством каждого.
	// Заполняется вместо Product, когда покупатель добавил в заявку больше
	// одной позиции или указал количество.
	Items []OrderItem `json:"items,omitempty"`
	// Files — пути приложенных файлов относительно каталога хранилища
	// (data/uploads/<ID>/<имя>), пусто, если ничего не приложено.
	Files []string `json:"files,omitempty"`
}

// OrderItem — одна позиция корзины: изделие, выбранное исполнение (если
// было) и количество.
type OrderItem struct {
	Slug    string `json:"slug"`
	Name    string `json:"name"`
	Variant string `json:"variant,omitempty"`
	Qty     int    `json:"qty"`
}

// Ограничения на длину полей: заявка приходит из открытой формы, поэтому
// размер проверяем до записи на диск.
const (
	maxName    = 100
	maxContact = 120
	maxMessage = 2000
	maxProduct = 80

	// maxItems — сколько разных позиций можно добавить в корзину заявки.
	maxItems = 30
	// maxQty — максимальное количество одной позиции в заявке.
	maxQty = 50

	// MaxFiles и MaxFileSize — лимиты вложений формы заявки: не больше 5
	// файлов, каждый до 10 МБ.
	MaxFiles    = 5
	MaxFileSize = 10 << 20
)

// UploadedFile — файл, приложенный к заявке до сохранения на диск.
type UploadedFile struct {
	Name string
	Data []byte
}

var unsafeFileChars = regexp.MustCompile(`[^A-Za-zА-Яа-яЁё0-9._-]+`)

// sanitizeFileName убирает из имени файла всё, что не буква, цифра, точка,
// дефис или подчёркивание — так к нему нельзя добавить путь вроде "../".
func sanitizeFileName(name string) string {
	name = filepath.Base(name)
	name = unsafeFileChars.ReplaceAllString(name, "_")
	if name == "" || name == "." || name == ".." {
		name = "file"
	}
	if r := []rune(name); len(r) > 80 {
		name = string(r[len(r)-80:]) // режем по символам, чтобы не порвать кириллицу
	}
	return name
}

// allowedExt — расширения, которые принимает форма.
var allowedExt = map[string]bool{
	".jpg": true, ".jpeg": true, ".png": true, ".gif": true, ".webp": true,
	".bmp": true, ".heic": true, ".heif": true, ".avif": true, ".pdf": true,
}

// allowedContent узнаёт изображение или PDF по первым байтам файла.
func allowedContent(data []byte) bool {
	switch http.DetectContentType(data) {
	case "image/jpeg", "image/png", "image/gif", "image/webp", "image/bmp", "application/pdf":
		return true
	}
	// HEIC/AVIF (фото с iPhone) стандартная библиотека не определяет.
	if len(data) >= 12 && string(data[4:8]) == "ftyp" {
		switch string(data[8:12]) {
		case "heic", "heix", "hevc", "heim", "heis", "mif1", "msf1", "avif", "avis":
			return true
		}
	}
	return false
}

// ValidateContent пропускает только изображения и PDF: атрибут accept в
// форме — подсказка браузеру, сервер он не защищает.
func ValidateContent(files []UploadedFile) error {
	for _, f := range files {
		if !allowedExt[strings.ToLower(filepath.Ext(f.Name))] || !allowedContent(f.Data) {
			return &ValidationError{Fields: map[string]string{
				"files": fmt.Sprintf("«%s» — принимаем только изображения и PDF", f.Name),
			}}
		}
	}
	return nil
}

// ValidationError описывает, какие поля формы заполнены неверно.
type ValidationError struct {
	Fields map[string]string
}

func (e *ValidationError) Error() string {
	keys := make([]string, 0, len(e.Fields))
	for k := range e.Fields {
		keys = append(keys, k)
	}
	return "orders: некорректные поля: " + strings.Join(keys, ", ")
}

// Validate проверяет заявку и нормализует пробелы в полях.
func (o *Order) Validate() error {
	// Имя и контакт — однострочные поля: перевод строки в них позволил бы
	// дорисовать в уведомлении чужие строки вроде «Контакт: …».
	o.Name = strings.Join(strings.Fields(o.Name), " ")
	o.Contact = strings.Join(strings.Fields(o.Contact), " ")
	o.Message = strings.TrimSpace(o.Message)
	o.Product = strings.TrimSpace(o.Product)

	fields := map[string]string{}
	switch {
	case o.Name == "":
		fields["name"] = "Укажите, как к вам обращаться"
	case utf8.RuneCountInString(o.Name) > maxName:
		fields["name"] = fmt.Sprintf("Не длиннее %d символов", maxName)
	}
	switch {
	case o.Contact == "":
		fields["contact"] = "Оставьте Telegram, телефон или почту"
	case utf8.RuneCountInString(o.Contact) > maxContact:
		fields["contact"] = fmt.Sprintf("Не длиннее %d символов", maxContact)
	}
	if utf8.RuneCountInString(o.Message) > maxMessage {
		fields["message"] = fmt.Sprintf("Не длиннее %d символов", maxMessage)
	}
	if utf8.RuneCountInString(o.Product) > maxProduct {
		fields["product"] = "Неизвестное изделие"
	}
	if len(o.Items) > maxItems {
		fields["items"] = fmt.Sprintf("Не больше %d позиций за раз", maxItems)
	}
	for i := range o.Items {
		it := &o.Items[i]
		it.Slug = strings.TrimSpace(it.Slug)
		it.Name = strings.TrimSpace(it.Name)
		it.Variant = strings.TrimSpace(it.Variant)
		switch {
		case it.Qty < 1:
			it.Qty = 1
		case it.Qty > maxQty:
			it.Qty = maxQty
		}
		if it.Slug == "" || utf8.RuneCountInString(it.Slug) > maxProduct {
			fields["items"] = "В корзине есть неизвестное изделие"
		}
	}
	if len(fields) > 0 {
		return &ValidationError{Fields: fields}
	}
	return nil
}

// Notifier отправляет уведомление о заявке во внешний канал вместе с
// приложенными файлами (nil или пустой список — заявка без вложений).
type Notifier interface {
	Notify(o Order, files []UploadedFile) error
}

// ValidateFiles проверяет вложения формы: не больше MaxFiles штук и не
// больше MaxFileSize байт каждый.
func ValidateFiles(headers []*multipart.FileHeader) error {
	if len(headers) > MaxFiles {
		return &ValidationError{Fields: map[string]string{
			"files": fmt.Sprintf("Не больше %d файлов", MaxFiles),
		}}
	}
	for _, h := range headers {
		if h.Size > MaxFileSize {
			return &ValidationError{Fields: map[string]string{
				"files": fmt.Sprintf("«%s» больше 10 МБ", h.Filename),
			}}
		}
	}
	return nil
}

// ReadFiles копирует содержимое вложений формы в память — этого достаточно
// для заявки: файлов немного и каждый ограничен MaxFileSize.
func ReadFiles(headers []*multipart.FileHeader) ([]UploadedFile, error) {
	out := make([]UploadedFile, 0, len(headers))
	for _, h := range headers {
		f, err := h.Open()
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(io.LimitReader(f, MaxFileSize+1))
		f.Close()
		if err != nil {
			return nil, err
		}
		out = append(out, UploadedFile{Name: h.Filename, Data: data})
	}
	return out, nil
}

// Store принимает и хранит заявки. Нулевое значение непригодно — используйте NewStore.
type Store struct {
	mu       sync.Mutex
	path     string
	notifier Notifier
	log      *slog.Logger
	seq      int
	// MaxUploadsBytes — потолок каталога вложений; 0 — без ограничения.
	MaxUploadsBytes int64
	now             func() time.Time
}

// NewStore создаёт хранилище заявок. path — файл в формате JSON Lines;
// пустой path отключает запись на диск. notifier и log могут быть nil.
func NewStore(path string, n Notifier, log *slog.Logger) *Store {
	if log == nil {
		log = slog.Default()
	}
	return &Store{path: path, notifier: n, log: log, now: time.Now}
}

// Submit проверяет заявку и сохраняет её вместе с вложениями, после чего
// отправляет уведомление. Недоставленное уведомление не отменяет приём:
// заявка уже на диске, поэтому такая ошибка только пишется в лог.
func (s *Store) Submit(o Order, files []UploadedFile) (Order, error) {
	if err := o.Validate(); err != nil {
		return o, err
	}

	s.mu.Lock()
	s.seq++
	now := s.now().UTC()
	o.CreatedAt = now
	o.ID = fmt.Sprintf("KP-%s-%03d", now.Format("20060102-150405"), s.seq)
	path := s.path
	s.mu.Unlock()

	if path != "" && len(files) > 0 && s.MaxUploadsBytes > 0 {
		used, err := dirSize(filepath.Join(filepath.Dir(path), "uploads"))
		if err != nil {
			return o, fmt.Errorf("размер вложений: %w", err)
		}
		for _, f := range files {
			used += int64(len(f.Data))
		}
		if used > s.MaxUploadsBytes {
			s.log.Error("каталог вложений заполнен: заявки с файлами отклоняются", "лимит", s.MaxUploadsBytes)
			return o, &ValidationError{Fields: map[string]string{
				"files": "Сейчас не можем принять файлы. Отправьте заявку без них, а файлы — в Telegram.",
			}}
		}
	}

	if path != "" && len(files) > 0 {
		saved, err := saveFiles(path, o.ID, files)
		if err != nil {
			return o, fmt.Errorf("сохранение вложений: %w", err)
		}
		o.Files = saved
	}

	if path != "" {
		if err := s.append(path, o); err != nil {
			return o, fmt.Errorf("сохранение заявки: %w", err)
		}
	}
	if s.notifier != nil {
		if err := s.notifier.Notify(o, files); err != nil {
			s.log.Error("заявка принята, но уведомление не доставлено", "id", o.ID, "err", err)
		}
	}
	return o, nil
}

// dirSize — суммарный размер файлов каталога; нет каталога — 0.
func dirSize(root string) (int64, error) {
	var total int64
	err := filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		if d.Type().IsRegular() {
			info, err := d.Info()
			if err != nil {
				return err
			}
			total += info.Size()
		}
		return nil
	})
	return total, err
}

// saveFiles пишет вложения на диск рядом с файлом заявок, в подкаталог
// uploads/<ID>, и возвращает их пути относительно каталога хранилища.
func saveFiles(ordersPath, orderID string, files []UploadedFile) ([]string, error) {
	dir := filepath.Join(filepath.Dir(ordersPath), "uploads", orderID)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	saved := make([]string, 0, len(files))
	for i, f := range files {
		// Номер в начале имени: два файла «image.jpg» не затрут друг друга.
		name := fmt.Sprintf("%02d_%s", i+1, sanitizeFileName(f.Name))
		if err := os.WriteFile(filepath.Join(dir, name), f.Data, 0o600); err != nil {
			return saved, err
		}
		saved = append(saved, filepath.ToSlash(filepath.Join("uploads", orderID, name)))
	}
	return saved, nil
}

func (s *Store) append(path string, o Order) error {
	if dir := filepath.Dir(path); dir != "." && dir != "" {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return err
		}
	}
	line, err := json.Marshal(o)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(append(line, '\n'))
	return err
}

// TelegramNotifier шлёт заявку в чат через Bot API. Создаётся только когда
// заданы переменные окружения TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID.
type TelegramNotifier struct {
	Token  string
	ChatID string
	Client *http.Client
	// APIBase позволяет подменить адрес Bot API в тестах.
	APIBase string
}

// NewTelegramNotifier возвращает nil, если бот не настроен.
func NewTelegramNotifier(token, chatID string) *TelegramNotifier {
	if token == "" || chatID == "" {
		return nil
	}
	return &TelegramNotifier{
		Token:   token,
		ChatID:  chatID,
		Client:  &http.Client{Timeout: 10 * time.Second},
		APIBase: "https://api.telegram.org",
	}
}

// Notify отправляет сообщение о заявке в Telegram, а затем — каждое
// вложение отдельным документом. Ошибка при отправке одного файла не
// прерывает остальные: до получателя должно дойти как можно больше.
func (t *TelegramNotifier) Notify(o Order, files []UploadedFile) error {
	var b strings.Builder
	b.WriteString("Заявка с сайта " + o.ID + "\n")
	b.WriteString("Имя: " + o.Name + "\n")
	b.WriteString("Контакт: " + o.Contact + "\n")
	if o.Product != "" {
		b.WriteString("Изделие: " + o.Product + "\n")
	}
	if len(o.Items) > 0 {
		b.WriteString("Позиции:\n")
		for i, it := range o.Items {
			line := fmt.Sprintf("%d. %s", i+1, it.Name)
			if it.Variant != "" {
				line += " — " + it.Variant
			}
			line += fmt.Sprintf(" × %d", it.Qty)
			b.WriteString(line + "\n")
		}
	}
	if o.Message != "" {
		b.WriteString("Сообщение: " + o.Message)
	}
	if len(files) > 0 {
		b.WriteString(fmt.Sprintf("\nВложений: %d", len(files)))
	}

	form := url.Values{}
	form.Set("chat_id", t.ChatID)
	form.Set("text", clipMessage(b.String()))
	form.Set("disable_web_page_preview", "true")

	client := t.client()
	base := t.apiBase()
	endpoint := fmt.Sprintf("%s/bot%s/sendMessage", base, t.Token)
	resp, err := client.Post(endpoint, "application/x-www-form-urlencoded", strings.NewReader(form.Encode()))
	if err != nil {
		return hideURL(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		var body bytes.Buffer
		_, _ = body.ReadFrom(resp.Body)
		return fmt.Errorf("telegram api: %s: %s", resp.Status, strings.TrimSpace(body.String()))
	}

	var sendErr error
	for _, f := range files {
		if err := t.sendDocument(client, base, f); err != nil {
			sendErr = err
		}
	}
	return sendErr
}

// maxTelegramText — запас до предела Bot API в 4096 единиц UTF-16: более
// длинное сообщение Telegram отклоняет целиком.
const maxTelegramText = 4000

func clipMessage(s string) string {
	n := 0
	for i, r := range s {
		if n += max(utf16.RuneLen(r), 1); n > maxTelegramText {
			return s[:i] + "\n… текст обрезан, полная заявка — в файле заявок"
		}
	}
	return s
}

// hideURL убирает из сетевой ошибки адрес запроса: в адресе Bot API лежит
// токен бота, и вместе с ошибкой он попал бы в лог.
func hideURL(err error) error {
	var ue *url.Error
	if errors.As(err, &ue) {
		return fmt.Errorf("telegram api: %w", ue.Err)
	}
	return err
}

func (t *TelegramNotifier) client() *http.Client {
	if t.Client != nil {
		return t.Client
	}
	return &http.Client{Timeout: 15 * time.Second}
}

func (t *TelegramNotifier) apiBase() string {
	if t.APIBase != "" {
		return strings.TrimRight(t.APIBase, "/")
	}
	return "https://api.telegram.org"
}

// sendDocument отправляет одно вложение через sendDocument Bot API.
func (t *TelegramNotifier) sendDocument(client *http.Client, base string, f UploadedFile) error {
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	if err := w.WriteField("chat_id", t.ChatID); err != nil {
		return err
	}
	part, err := w.CreateFormFile("document", sanitizeFileName(f.Name))
	if err != nil {
		return err
	}
	if _, err := part.Write(f.Data); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}

	endpoint := fmt.Sprintf("%s/bot%s/sendDocument", base, t.Token)
	resp, err := client.Post(endpoint, w.FormDataContentType(), &body)
	if err != nil {
		return hideURL(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		var respBody bytes.Buffer
		_, _ = respBody.ReadFrom(resp.Body)
		return fmt.Errorf("telegram api sendDocument: %s: %s", resp.Status, strings.TrimSpace(respBody.String()))
	}
	return nil
}
