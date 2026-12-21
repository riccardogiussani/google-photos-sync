package main

import (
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
)

const host = "it.googlephotos.sync"
const maxPhoto = 24 << 20

type request struct {
	Op, Root, Album, Filename, Content, Digest string
	Offset                                     int
}
type localFile struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
}
type result struct {
	Files  []localFile `json:"files,omitempty"`
	More   bool        `json:"more,omitempty"`
	OK     bool        `json:"ok"`
	Root   string      `json:"root,omitempty"`
	Status string      `json:"status,omitempty"`
	Digest string      `json:"digest,omitempty"`
	Error  string      `json:"error,omitempty"`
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
	dest := filepath.Join(dir, "GooglePhotosSync.exe")
	if !strings.EqualFold(dest, self) {
		b, err := os.ReadFile(self)
		if err != nil {
			return err
		}
		if err = atomicWrite(dest, b); err != nil {
			return err
		}
	}
	for _, browser := range []string{"Mozilla", "Google\\Chrome", "Microsoft\\Edge", "Chromium"} {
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
		if out, err := exec.Command(reg, "add", "HKCU\\Software\\"+browser+"\\NativeMessagingHosts\\"+host, "/ve", "/t", "REG_SZ", "/d", path, "/f").CombinedOutput(); err != nil {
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
	if q.Op != "probe" && q.Op != "save" && q.Op != "list" {
		return r, errors.New("Operazione sconosciuta")
	}
	if !safeName(q.Album) || (q.Op != "list" && !safeName(q.Filename)) {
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

		if q.Op == "save" {
			if err = os.Mkdir(albumRoot, 0700); err != nil && !errors.Is(err, os.ErrExist) {
				return r, err
			}
		}

		actual, err = filepath.EvalSymlinks(albumRoot)
		if q.Op != "save" && errors.Is(err, os.ErrNotExist) {
			r.Status = "missing"
			return r, nil
		}

		if err != nil || !strings.EqualFold(actual, albumRoot) {
			return r, errors.New("Cartella anno non accessibile o reindirizzata")
		}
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
func serve(in io.Reader, out io.Writer) error {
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
		r, err = handle(q)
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
		err = install()
	} else {
		err = serve(os.Stdin, os.Stdout)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
