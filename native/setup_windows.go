//go:build setup

package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

const extensionArchiveName = "GooglePhotosSyncExtension.zip"

// Set by the release build so setup accepts only its matching archive.
var extensionArchiveSHA256 string

func init() {
	launchSetup = func() error {
		err := installRelease()
		if err != nil {
			title, _ := syscall.UTF16PtrFromString("GooglePhotos Sync")
			message, _ := syscall.UTF16PtrFromString(err.Error())
			box := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
			box.Call(0, uintptr(unsafe.Pointer(message)), uintptr(unsafe.Pointer(title)), 0x10)
		}
		return err
	}
}

func installRelease() error {
	if !filepath.IsAbs(os.Getenv("LOCALAPPDATA")) {
		return errors.New("Windows did not provide a local application data path")
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	root := appDir()
	if strings.EqualFold(self, filepath.Join(root, hostFilename)) {
		return install()
	}
	archivePath := filepath.Join(filepath.Dir(self), extensionArchiveName)
	payload, err := os.ReadFile(archivePath)
	if errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("Extract both release files first. Keep %s next to setupGooglePhotosSync.exe", extensionArchiveName)
	}
	if err != nil {
		return err
	}
	if fmt.Sprintf("%x", sha256.Sum256(payload)) != extensionArchiveSHA256 {
		return errors.New("The extension ZIP does not match this setup. Extract both files from the same release ZIP")
	}
	bundle, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return err
	}
	files, err := readExtensionFiles(bundle)
	if err != nil {
		return err
	}
	extensionDir := filepath.Join(root, "extension")
	if err := prepareExtensionDirectory(extensionDir, files); err != nil {
		return err
	}
	if err := install(); err != nil {
		return fmt.Errorf("Install the native host: %w", err)
	}
	for name, content := range files {
		if name == "manifest.json" {
			continue
		}
		if err := atomicWrite(filepath.Join(extensionDir, filepath.FromSlash(name)), content); err != nil {
			return fmt.Errorf("Write extension file %q: %w", name, err)
		}
	}
	if err := atomicWrite(filepath.Join(extensionDir, "manifest.json"), files["manifest.json"]); err != nil {
		return fmt.Errorf("Write extension manifest: %w", err)
	}

	explorer := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "explorer.exe"), root)
	if err := explorer.Start(); err != nil {
		return fmt.Errorf("Installation complete. Open %s in File Explorer: %w", root, err)
	}
	explorer.Process.Release()
	return nil
}

func readExtensionFiles(bundle *zip.Reader) (map[string][]byte, error) {
	files := make(map[string][]byte, len(bundle.File))
	names := make(map[string]bool, len(bundle.File))
	for _, entry := range bundle.File {
		key := strings.ToLower(entry.Name)
		if !fs.ValidPath(entry.Name) || !entry.Mode().IsRegular() || names[key] {
			return nil, fmt.Errorf("Invalid extension entry %q", entry.Name)
		}
		for _, part := range strings.Split(entry.Name, "/") {
			if !safeName(part) {
				return nil, fmt.Errorf("Invalid extension path %q", entry.Name)
			}
		}
		content, err := fs.ReadFile(bundle, entry.Name)
		if err != nil {
			return nil, err
		}
		files[entry.Name], names[key] = content, true
	}
	return files, nil
}

func prepareExtensionDirectory(dir string, files map[string][]byte) error {
	var expected, current struct{ Key string }
	if err := json.Unmarshal(files["manifest.json"], &expected); err != nil || expected.Key == "" {
		return errors.New("The release ZIP has no valid extension manifest")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	if err := checkExistingAlbum(dir); err != nil {
		return err
	}
	manifestPath := filepath.Join(dir, "manifest.json")
	manifest, err := os.ReadFile(manifestPath)
	if err == nil {
		if err := json.Unmarshal(manifest, &current); err != nil || current.Key != expected.Key {
			return errors.New("The destination contains another browser extension")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	for name, content := range files {
		parent := dir
		parts := strings.Split(name, "/")
		for _, part := range parts[:len(parts)-1] {
			parent = filepath.Join(parent, part)
			if err := os.Mkdir(parent, 0700); err != nil && !errors.Is(err, os.ErrExist) {
				return err
			}
			if err := checkExistingAlbum(parent); err != nil {
				return err
			}
		}
		path := filepath.Join(parent, parts[len(parts)-1])
		info, err := os.Lstat(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("Invalid extension destination %q", path)
		}
		if current.Key == "" {
			existing, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if !bytes.Equal(existing, content) {
				return fmt.Errorf("The destination already contains a different file at %q", path)
			}
		}
	}
	return nil
}
