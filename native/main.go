package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const host = "it.googlephotos.sync"
const maxPhoto = 24 << 20
const maxZIPChunk = 512 << 10
const windowsSharingViolation = syscall.Errno(32)
const hostFilename = "GooglePhotosSync.exe"

var launchSetup = install

type request struct {
	Op, Root, Album, Filename, Content, Digest string
	Archive                                    string
	Offset, Expected                           int
	ArchiveBytes, ChunkOffset                  int64
	Names                                      []string
}
type localFile struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
}
type result struct {
	Digests  map[string]string `json:"digests,omitempty"`
	Archive  string            `json:"archive,omitempty"`
	Imported int               `json:"imported,omitempty"`
	Files    []localFile       `json:"files,omitempty"`
	More     bool              `json:"more,omitempty"`
	OK       bool              `json:"ok"`
	Root     string            `json:"root,omitempty"`
	Status   string            `json:"status,omitempty"`
	Digest   string            `json:"digest,omitempty"`
	Error    string            `json:"error,omitempty"`
}

func appDir() string { return filepath.Join(os.Getenv("LOCALAPPDATA"), "GooglePhotosSync") }
func atomicWrite(name string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(name), ".gps-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), name)
}
func install() error {
	dir := appDir()
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	dest := filepath.Join(dir, hostFilename)
	if !strings.EqualFold(dest, self) {
		b, err := os.ReadFile(self)
		if err != nil {
			return err
		}
		if err = atomicWrite(dest, b); err != nil {
			return err
		}
	}
	for _, browser := range []string{"Mozilla", `Google\Chrome`, `BraveSoftware\Brave-Browser`, `Microsoft\Edge`, "Chromium"} {
		m := map[string]any{"name": host, "description": "GooglePhotos Sync", "type": "stdio", "path": dest}
		name := "chromium.json"
		if browser == "Mozilla" {
			name = "firefox.json"
			m["allowed_extensions"] = []string{"googlephotos-sync@local"}
		} else {
			m["allowed_origins"] = []string{"chrome-extension://eiblkdgfbmgbgignfcofahdkacgmfmcp/"}
		}
		path := filepath.Join(dir, name)
		b, err := json.Marshal(m)
		if err != nil {
			return err
		}
		if err = atomicWrite(path, b); err != nil {
			return err
		}
		reg := filepath.Join(os.Getenv("SystemRoot"), "System32", "reg.exe")
		command := exec.Command(reg, "add", "HKCU\\Software\\"+browser+"\\NativeMessagingHosts\\"+host, "/ve", "/t", "REG_SZ", "/d", path, "/f")
		command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		if out, err := command.CombinedOutput(); err != nil {
			return fmt.Errorf("registration: %s: %w", out, err)
		}
	}
	return nil
}
func safeName(s string) bool {
	return s != "" && filepath.IsLocal(s) && filepath.Base(s) == s && !strings.ContainsAny(s, "<>:\"/\\|?*") && !strings.HasPrefix(s, ".") && strings.TrimRight(s, ". ") == s && strings.IndexFunc(s, func(r rune) bool { return r < 32 }) < 0
}

// Validate the received container before publishing a file with its original extension.
func matchesPhoto(ext string, b []byte) bool {
	switch ext {
	case ".jpg", ".jpeg":
		return bytes.HasPrefix(b, []byte{255, 216, 255})
	case ".png":
		return bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n"))
	case ".gif":
		return bytes.HasPrefix(b, []byte("GIF87a")) || bytes.HasPrefix(b, []byte("GIF89a"))
	case ".webp":
		return len(b) >= 16 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP"
	case ".tif", ".tiff":
		return bytes.HasPrefix(b, []byte("II\x2a\x00")) || bytes.HasPrefix(b, []byte("MM\x00\x2a"))
	case ".heic", ".heif", ".avif":
		if len(b) < 16 || string(b[4:8]) != "ftyp" {
			return false
		}
		size := int64(binary.BigEndian.Uint32(b[:4]))
		if size < 16 || size > int64(len(b)) || size%4 != 0 {
			return false
		}
		var hevc, generic, av1 bool
		for off := 8; int64(off) < size; off += 4 {
			if off == 12 {
				continue
			} // Minor version, not a compatible brand.
			switch string(b[off : off+4]) {
			case "heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs":
				hevc = true
			case "mif1", "msf1":
				generic = true
			case "avif", "avis":
				av1 = true
			}
		}
		if ext == ".avif" {
			return av1
		}
		return !av1 && (hevc || (ext == ".heif" && generic))
	}
	return false
}

func regularHash(p string) (string, error) {
	info, err := os.Lstat(p)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", errors.New("Destinazione non regolare")
	}
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	_, err = io.Copy(h, f)
	return hex.EncodeToString(h.Sum(nil)), err
}
func albumYear(name string) string {
	if len(name) < 4 || name[:2] != "20" {
		return ""
	}

	for i := 2; i < 4; i++ {
		if name[i] < '0' || name[i] > '9' {
			return ""
		}
	}

	if len(name) > 4 && name[4] >= '0' && name[4] <= '9' {
		return ""
	}

	return name[:4]
}

// Stage an entire new album before making it visible at its final path.
func importAlbumZIP(archive, parent, album string, expected int, digests map[string]string, names ...string) (int, error) {
	if !filepath.IsAbs(archive) || !strings.EqualFold(filepath.Ext(archive), ".zip") {
		return 0, errors.New("Percorso ZIP non valido")
	}
	info, err := os.Lstat(archive)
	if err != nil {
		return 0, err
	}
	if !info.Mode().IsRegular() {
		return 0, errors.New("Archivio ZIP non regolare")
	}
	target := filepath.Join(parent, album)
	if len(names) == 0 {
		if _, err := os.Lstat(target); !errors.Is(err, os.ErrNotExist) {
			return 0, errors.New("La destinazione dell’album esiste o non è accessibile")
		}
	} else if err := checkExistingAlbum(target); err != nil {
		return 0, err
	}
	allowed := make(map[string]bool, len(names))
	folded := make(map[string]bool, len(names))
	for _, name := range names {
		key := strings.ToLower(name)
		if !safeName(name) || folded[key] {
			return 0, errors.New("Nomi della selezione ZIP non validi o duplicati")
		}
		folded[key], allowed[name] = true, true
	}
	if len(names) > 0 && len(names) != expected {
		return 0, errors.New("Numero di nomi della selezione ZIP non valido")
	}
	reader, err := zip.OpenReader(archive)
	if err != nil {
		return 0, err
	}
	defer reader.Close()

	stage, err := os.MkdirTemp(parent, ".gps-album-*")
	if err != nil {
		return 0, err
	}
	defer os.RemoveAll(stage)
	imported := 0
	for _, entry := range reader.File {
		if entry.Name == album+"/" && entry.Mode().IsDir() {
			continue
		}
		name := strings.TrimPrefix(entry.Name, album+"/")
		if !safeName(name) || !entry.Mode().IsRegular() {
			return 0, fmt.Errorf("Voce ZIP non supportata: %q", entry.Name)
		}
		if len(names) > 0 && !allowed[name] {
			return 0, fmt.Errorf("File inatteso nello ZIP dei mancanti: %q", name)
		}
		delete(allowed, name)
		if err := extractAlbumEntry(entry, filepath.Join(stage, name)); err != nil {
			return 0, fmt.Errorf("Estrazione di %q: %w", entry.Name, err)
		}
		imported++
	}
	if imported == 0 || imported != expected {
		return 0, fmt.Errorf("Lo ZIP contiene %d file, attesi %d", imported, expected)
	}
	if len(names) > 0 {
		return imported, publishSelectedZIP(stage, target, names, digests)
	}
	from, err := syscall.UTF16PtrFromString(stage)
	if err != nil {
		return 0, err
	}
	to, err := syscall.UTF16PtrFromString(target)
	if err != nil {
		return 0, err
	}
	// Windows can briefly deny a directory rename after its children are written.
	deadline := time.Now().Add(15 * time.Second)
	err = syscall.MoveFile(from, to)
	for errors.Is(err, syscall.ERROR_ACCESS_DENIED) || errors.Is(err, windowsSharingViolation) {
		if _, targetErr := os.Lstat(target); !errors.Is(targetErr, os.ErrNotExist) {
			break
		}
		remaining := time.Until(deadline)
		if remaining <= 0 {
			break
		}
		time.Sleep(min(250*time.Millisecond, remaining))
		if time.Now().Before(deadline) {
			err = syscall.MoveFile(from, to)
		}
	}
	if err != nil {
		return 0, fmt.Errorf("Pubblicazione della cartella album %q: %w", target, err)
	}
	return imported, nil
}

func checkExistingAlbum(path string) error {
	actual, err := filepath.EvalSymlinks(path)
	if err != nil || !strings.EqualFold(actual, path) {
		return errors.New("Cartella album non accessibile o reindirizzata")
	}
	info, err := os.Stat(path)
	if err != nil || !info.IsDir() {
		return errors.New("Destinazione album non valida")
	}
	return nil
}

func publishSelectedZIP(stage, target string, names []string, digests map[string]string) error {
	if err := checkExistingAlbum(target); err != nil {
		return err
	}
	var missing []string
	for _, name := range names {
		staged, err := regularHash(filepath.Join(stage, name))
		if err != nil {
			return err
		}
		digests[name] = staged
		current, err := regularHash(filepath.Join(target, name))
		if errors.Is(err, os.ErrNotExist) {
			missing = append(missing, name)
			continue
		}
		if err != nil {
			return err
		}
		if current != staged {
			return fmt.Errorf("File locale in conflitto: %q", name)
		}
	}
	for _, name := range missing {
		from, err := syscall.UTF16PtrFromString(filepath.Join(stage, name))
		if err != nil {
			return err
		}
		to, err := syscall.UTF16PtrFromString(filepath.Join(target, name))
		if err != nil {
			return err
		}
		if err := syscall.MoveFile(from, to); err != nil {
			return fmt.Errorf("Pubblicazione di %q: %w", name, err)
		}
	}
	return nil
}

func extractAlbumEntry(entry *zip.File, target string) error {
	src, err := entry.Open()
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, src)
	if err == nil {
		err = dst.Sync()
	}
	return errors.Join(err, dst.Close())
}

func handle(q request) (result, error) {
	var r result
	conf := filepath.Join(appDir(), "root.json")
	if q.Op == "configure" {
		if !filepath.IsAbs(q.Root) {
			return r, errors.New("Inserire un percorso assoluto")
		}
		root, err := filepath.EvalSymlinks(q.Root)
		if err != nil {
			return r, err
		}
		info, err := os.Stat(root)
		if err != nil || !info.IsDir() {
			return r, errors.New("Selezionare una cartella esistente")
		}
		b, _ := json.Marshal(root)
		if err = os.MkdirAll(appDir(), 0700); err != nil {
			return r, err
		}
		r.Root = root
		return r, atomicWrite(conf, b)
	}
	var root string
	b, err := os.ReadFile(conf)
	if q.Op == "settings" && errors.Is(err, os.ErrNotExist) {
		home, err := os.UserHomeDir()
		r.Root = filepath.Join(home, "Pictures")
		return r, err
	}
	if err != nil {
		return r, errors.New("Configurare Pictures con l'ingranaggio")
	}
	if err = json.Unmarshal(b, &root); err != nil {
		return r, err
	}
	if q.Op == "settings" {
		r.Root = root
		return r, nil
	}
	if q.Root != "" && !strings.EqualFold(q.Root, root) {
		return r, errors.New("Configurazione cambiata: riprovare")
	}
	if q.Op != "probe" && q.Op != "save" && q.Op != "list" && q.Op != "importAlbumZIP" {
		return r, errors.New("Operazione sconosciuta")
	}
	if !safeName(q.Album) || ((q.Op == "probe" || q.Op == "save") && !safeName(q.Filename)) {
		return r, errors.New("Nome album o file non valido")
	}
	ext := strings.ToLower(filepath.Ext(q.Filename))

	actual, err := filepath.EvalSymlinks(root)
	if err != nil || !strings.EqualFold(actual, root) {
		return r, errors.New("Cartella configurata cambiata")
	}
	albumRoot := root
	if year := albumYear(q.Album); year != "" {
		albumRoot = filepath.Join(root, year)

		if q.Op == "save" || (q.Op == "importAlbumZIP" && len(q.Names) == 0) {
			if err = os.Mkdir(albumRoot, 0700); err != nil && !errors.Is(err, os.ErrExist) {
				return r, err
			}
		}

		actual, err = filepath.EvalSymlinks(albumRoot)
		if q.Op != "save" && q.Op != "importAlbumZIP" && errors.Is(err, os.ErrNotExist) {
			r.Status = "missing"
			return r, nil
		}

		if err != nil || !strings.EqualFold(actual, albumRoot) {
			return r, errors.New("Cartella anno non accessibile o reindirizzata")
		}
	}

	if q.Op == "importAlbumZIP" {
		if len(q.Names) > 0 {
			r.Digests = make(map[string]string, len(q.Names))
		}
		r.Imported, err = importAlbumZIP(q.Archive, albumRoot, q.Album, q.Expected, r.Digests, q.Names...)
		return r, err
	}

	album := filepath.Join(albumRoot, q.Album)
	if q.Op == "save" {
		if err = os.Mkdir(album, 0700); err != nil && !errors.Is(err, os.ErrExist) {
			return r, err
		}
	}
	actual, err = filepath.EvalSymlinks(album)
	if q.Op != "save" && errors.Is(err, os.ErrNotExist) {
		r.Status = "missing"
		return r, nil
	}
	if err != nil || !strings.EqualFold(actual, album) {
		return r, errors.New("Cartella album non accessibile o reindirizzata")
	}
	if q.Op == "list" {
		entries, err := os.ReadDir(album)
		if err != nil {
			return r, err
		}
		if q.Offset < 0 || q.Offset > len(entries) {
			return r, errors.New("Inventario locale cambiato")
		}
		end := min(len(entries), q.Offset+256)
		for _, entry := range entries[q.Offset:end] {
			if !entry.IsDir() {
				info, err := entry.Info()
				if err != nil {
					return r, err
				}
				r.Files = append(r.Files, localFile{entry.Name(), info.Size()})
			}
		}
		r.Status = "directory"
		r.More = end < len(entries)
		return r, nil
	}
	target := filepath.Join(album, q.Filename)
	digest, err := regularHash(target)
	if err == nil {
		r.Status = "exists"
		r.Digest = digest
		return r, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return r, err
	}
	if q.Op == "probe" {
		r.Status = "missing"
		return r, nil
	}
	body, err := base64.StdEncoding.DecodeString(q.Content)
	if err != nil || len(body) > maxPhoto || !matchesPhoto(ext, body) {
		return r, fmt.Errorf("Il contenuto ricevuto non corrisponde al formato %s. File non salvato", ext)
	}
	sum := sha256.Sum256(body)
	r.Digest = hex.EncodeToString(sum[:])
	if r.Digest != q.Digest {
		return r, errors.New("SHA-256 non corrispondente")
	}
	tmp, err := os.CreateTemp(album, ".gps-*.tmp")
	if err != nil {
		return r, err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(body)
	if err == nil {
		err = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err != nil {
		return r, err
	}
	if closeErr != nil {
		return r, closeErr
	}
	stored, err := regularHash(tmp.Name())
	if err != nil || stored != r.Digest {
		return r, errors.New("Verifica del file temporaneo fallita")
	}
	// Publish atomically without replacing a file created by another process.
	from, err := syscall.UTF16PtrFromString(tmp.Name())
	if err != nil {
		return r, err
	}
	to, err := syscall.UTF16PtrFromString(target)
	if err != nil {
		return r, err
	}
	if err = syscall.MoveFile(from, to); err != nil {
		return r, err
	}
	r.Status = "saved"
	return r, nil
}

type zipTransfer struct {
	file     *os.File
	target   request
	received int64
}

func (z *zipTransfer) handle(q request) (result, error) {
	switch q.Op {
	case "beginAlbumZIP":
		if z.file != nil || q.Expected <= 0 || q.ArchiveBytes <= 0 {
			return result{}, errors.New("Parametri trasferimento ZIP non validi")
		}
		local, err := handle(request{Op: "list", Root: q.Root, Album: q.Album})
		if err != nil {
			return result{}, err
		}
		if (len(q.Names) == 0 && local.Status != "missing") ||
			(len(q.Names) > 0 && (local.Status != "directory" || len(q.Names) != q.Expected)) {
			return result{}, errors.New("La destinazione è cambiata o la selezione ZIP non è valida")
		}
		file, err := os.CreateTemp("", "googlephotos-sync-*.zip")
		if err != nil {
			return result{}, err
		}
		z.file = file
		z.target = request{Op: "importAlbumZIP", Root: q.Root, Album: q.Album,
			Archive: file.Name(), Expected: q.Expected, ArchiveBytes: q.ArchiveBytes, Names: q.Names}
		z.received = 0
		return result{Archive: file.Name()}, nil
	case "appendAlbumZIP":
		if z.file == nil || q.ChunkOffset != z.received ||
			len(q.Content) > base64.StdEncoding.EncodedLen(maxZIPChunk) {
			return result{}, errors.New("Blocco ZIP fuori sequenza o troppo grande")
		}
		data, err := base64.StdEncoding.DecodeString(q.Content)
		if err != nil || len(data) == 0 || len(data) > maxZIPChunk ||
			int64(len(data)) > z.target.ArchiveBytes-z.received {
			return result{}, errors.New("Blocco ZIP non valido")
		}
		if _, err := z.file.Write(data); err != nil {
			return result{}, err
		}
		z.received += int64(len(data))
		return result{}, nil
	case "finishAlbumZIP":
		if z.file == nil || z.received != z.target.ArchiveBytes {
			return result{}, errors.New("Archivio ZIP incompleto")
		}
		file := z.file
		z.file = nil
		if err := errors.Join(file.Sync(), file.Close()); err != nil {
			return result{}, err
		}
		r, err := handle(z.target)
		if err != nil {
			return result{}, err
		}
		if err := os.Remove(z.target.Archive); err != nil {
			r.Archive = z.target.Archive
		}
		return r, nil
	default:
		return handle(q)
	}
}

func serve(in io.Reader, out io.Writer) error {
	var transfer zipTransfer
	defer func() {
		if transfer.file != nil {
			transfer.file.Close()
		}
	}()
	for {
		if err := exchange(in, out, &transfer); err != nil {
			if err == io.EOF {
				return nil
			}
			return err
		}
	}
}

func exchange(in io.Reader, out io.Writer, transfer *zipTransfer) error {
	var size uint32
	if err := binary.Read(in, binary.LittleEndian, &size); err != nil {
		return err
	}
	if size == 0 || size > 34<<20 {
		return errors.New("invalid request size")
	}
	buf := make([]byte, size)
	if _, err := io.ReadFull(in, buf); err != nil {
		return err
	}
	var q request
	var r result
	err := json.Unmarshal(buf, &q)
	if err == nil {
		r, err = transfer.handle(q)
	}
	if err != nil {
		r = result{Error: err.Error()}
	} else {
		r.OK = true
	}
	msg, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if err = binary.Write(out, binary.LittleEndian, uint32(len(msg))); err != nil {
		return err
	}
	_, err = out.Write(msg)
	return err
}
func main() {
	var err error
	if len(os.Args) == 1 || os.Args[1] == "--install" {
		err = launchSetup()
	} else {
		err = serve(os.Stdin, os.Stdout)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
