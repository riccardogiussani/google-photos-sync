package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestZIPTransfer(t *testing.T) {
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	entry, err := writer.Create("photo.heic")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.Write([]byte("original bytes")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}

	t.Setenv("LOCALAPPDATA", t.TempDir())
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := handle(request{Op: "configure", Root: root}); err != nil {
		t.Fatal(err)
	}
	for _, sample := range []struct {
		album    string
		expected int
	}{{"2026 Short album", 2}, {"2026 Album", 1}} {
		var transfer zipTransfer
		begin, err := transfer.handle(request{Op: "beginAlbumZIP", Root: root,
			Album: sample.album, Expected: sample.expected, ArchiveBytes: int64(archive.Len())})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if transfer.file != nil {
				transfer.file.Close()
			}
			os.Remove(begin.Archive)
		})
		if _, err := transfer.handle(request{Op: "finishAlbumZIP"}); err == nil {
			t.Fatal("incomplete ZIP accepted")
		}
		for offset, chunk := range [][]byte{archive.Bytes()[:1], archive.Bytes()[1:]} {
			_, err := transfer.handle(request{Op: "appendAlbumZIP",
				ChunkOffset: int64(offset), Content: base64.StdEncoding.EncodeToString(chunk)})
			if err != nil {
				t.Fatal(err)
			}
		}
		reply, err := transfer.handle(request{Op: "finishAlbumZIP"})
		_, statErr := os.Stat(begin.Archive)
		if sample.expected == 2 {
			if err == nil || statErr != nil {
				t.Fatalf("failed extraction must keep the archive: import=%v archive=%v", err, statErr)
			}
			continue
		}
		if err != nil || reply.Imported != 1 || !errors.Is(statErr, fs.ErrNotExist) {
			t.Fatalf("expected one extracted file and archive removal: %+v, %v, %v", reply, err, statErr)
		}
		got, err := os.ReadFile(filepath.Join(root, "2026", sample.album, "photo.heic"))
		if err != nil || string(got) != "original bytes" {
			t.Fatalf("unexpected extracted content %q: %v", got, err)
		}
	}
}

func TestImportAlbumZIP(t *testing.T) {
	for _, entry := range []string{"photo.heic", "../outside.heic", "PHOTO.HEIC"} {
		t.Run(entry, func(t *testing.T) {
			parent := t.TempDir()
			archive := filepath.Join(parent, "export.zip")
			file, err := os.Create(archive)
			if err != nil {
				t.Fatal(err)
			}
			writer := zip.NewWriter(file)
			for _, name := range []string{"Album/first.heic", entry} {
				if entry == "PHOTO.HEIC" && name == "Album/first.heic" {
					name = "Album/photo.heic"
				}
				out, err := writer.Create(name)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := out.Write([]byte("original bytes")); err != nil {
					t.Fatal(err)
				}
			}
			if err := errors.Join(writer.Close(), file.Close()); err != nil {
				t.Fatal(err)
			}
			if _, err := importAlbumZIP(archive, parent, "Incomplete", 3, nil); err == nil {
				t.Fatal("wrong file count accepted")
			}
			count, err := importAlbumZIP(archive, parent, "Album", 2, nil)
			album := filepath.Join(parent, "Album")
			if entry != "photo.heic" {
				if err == nil {
					t.Fatal("invalid archive accepted")
				}
				if _, err := os.Lstat(album); !errors.Is(err, fs.ErrNotExist) {
					t.Fatalf("album unexpectedly published: %v", err)
				}
				return
			}
			if err != nil || count != 2 {
				t.Fatalf("imported %d files: %v", count, err)
			}
			got, err := os.ReadFile(filepath.Join(album, entry))
			if err != nil || string(got) != "original bytes" {
				t.Fatalf("unexpected extracted content %q: %v", got, err)
			}
			if _, err := importAlbumZIP(archive, parent, "Album", 2, nil); err == nil {
				t.Fatal("existing album accepted")
			}
		})
	}
}

func TestImportSelectedZIP(t *testing.T) {
	parent := t.TempDir()
	target := filepath.Join(parent, "Album")
	if err := os.Mkdir(target, 0700); err != nil {
		t.Fatal(err)
	}
	existing := filepath.Join(target, "present.jpg")
	if err := os.WriteFile(existing, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	archive := filepath.Join(parent, "selected.zip")
	file, err := os.Create(archive)
	if err != nil {
		t.Fatal(err)
	}
	writer := zip.NewWriter(file)
	entry, err := writer.Create("new.heic")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.Write([]byte("original bytes")); err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(writer.Close(), file.Close()); err != nil {
		t.Fatal(err)
	}
	digests := make(map[string]string)
	if _, err := importAlbumZIP(archive, parent, "Album", 1, digests, "unexpected.heic"); err == nil {
		t.Fatal("unexpected archive filename accepted")
	}
	count, err := importAlbumZIP(archive, parent, "Album", 1, digests, "new.heic")
	if err != nil || count != 1 {
		t.Fatalf("selected import: count=%d, error=%v", count, err)
	}
	added := filepath.Join(target, "new.heic")
	if digest, err := regularHash(added); err != nil || digest == "" || digest != digests["new.heic"] {
		t.Fatalf("published file digest mismatch: %q, %v", digest, err)
	}
	if got, err := os.ReadFile(existing); err != nil || string(got) != "existing" {
		t.Fatalf("existing file changed: %q, %v", got, err)
	}
	if err := os.WriteFile(added, []byte("different local file"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := importAlbumZIP(archive, parent, "Album", 1, digests, "new.heic"); err == nil {
		t.Fatal("conflicting destination accepted")
	}
	if got, err := os.ReadFile(added); err != nil || string(got) != "different local file" {
		t.Fatalf("conflicting file changed: %q, %v", got, err)
	}
}

func TestPhotoContainers(t *testing.T) {
	for _, c := range []struct {
		ext, data string
		ok        bool
	}{
		{".png", "\x89PNG\r\n\x1a\n", true}, {".gif", "GIF89a", true},
		{".webp", "RIFFxxxxWEBPVP8 ", true}, {".tif", "MM\x00*", true},
		{".heic", "\x00\x00\x00\x14ftypmif1\x00\x00\x00\x00heic", true},
		{".heif", "\x00\x00\x00\x10ftypmif1\x00\x00\x00\x00", true},
		{".avif", "\x00\x00\x00\x14ftypavif\x00\x00\x00\x00mif1", true},
		{".heif", "\x00\x00\x00\x14ftypavif\x00\x00\x00\x00mif1", false},
		{".heic", "\xff\xd8\xff", false}, {".heic", "\x00\x00\x00\xffftypheic\x00\x00\x00\x00", false},
	} {
		if matchesPhoto(c.ext, []byte(c.data)) != c.ok {
			t.Errorf("wrong result for %q %x", c.ext, c.data)
		}
	}
}

func TestAlbumYear(t *testing.T) {
	cases := map[string]string{
		"2026 Natale":   "2026",
		"2025 - Spagna": "2025",
		"2024Roma":      "2024",
		"2000":          "2000",
		"2099 Album":    "2099",
		"The Office":    "",
		"Vacanze 2025":  "",
		"1999 Album":    "",
		"20260 Album":   "",
		"20XX Album":    "",
		"202":           "",
		"":              "",
	}

	for name, expected := range cases {
		if actual := albumYear(name); actual != expected {
			t.Errorf("albumYear(%q) = %q; expected %q", name, actual, expected)
		}
	}
}
