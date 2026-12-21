package main

import "testing"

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
