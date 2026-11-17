package main

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"encoding/base64"
	"encoding/hex"
	"hash/crc32"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestMapDecryptsKnownGameEntry(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	data, _ := hex.DecodeString("99d8b45083f83234121b3e35cbc129bb7ce0f6e75d4dd883096a54e48303a3ad2fac1d85f3a3fd1ce3b1935fe312c41c207bf22a392886867a54d680a85052265dd207b58977a624b1ccdfdef5b6741adbefd6e9bc7d1b7254191670817d563d1a0d1b665f5c9dd3c5bb7bbc")
	const crc uint32 = 3709244704
	// ============================================================================
	// ACT
	// ============================================================================
	decryptMapEntry(data, crc)
	reader := flate.NewReader(bytes.NewReader(data))
	decoded, err := io.ReadAll(reader)
	reader.Close()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(decoded) != 122 || crc32.ChecksumIEEE(decoded) != crc || !bytes.HasPrefix(decoded, []byte("<svg")) {
		t.Fatalf("game entry did not decode: length=%d err=%v", len(decoded), err)
	}
}

func TestMapListsAndReadsTilesFromArchive(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := filepath.Join(t.TempDir(), "[C] Game")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	file, err := os.Create(filepath.Join(dir, "territories_calypsosystem_01.pak"))
	if err != nil {
		t.Fatal(err)
	}
	writer := zip.NewWriter(file)
	payload := []byte("test tile")
	entry, err := writer.CreateRaw(&zip.FileHeader{Name: mapPrefix + "x1/01_01.jpg", Method: 0, CRC32: crc32.ChecksumIEEE(payload), CompressedSize64: uint64(len(payload)), UncompressedSize64: uint64(len(payload))})
	if err != nil {
		t.Fatal(err)
	}
	entry.Write(payload)
	writer.Close()
	file.Close()
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := mapEntries(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	tile, err := mapEntries(dir, "x1/01_01.jpg")
	// ============================================================================
	// ASSERT
	// ============================================================================
	names := result.([]string)
	if len(names) != 1 || names[0] != "x1/01_01.jpg" || err != nil || tile != base64.StdEncoding.EncodeToString(payload) {
		t.Fatalf("unexpected map result: %v %v %v", names, tile, err)
	}
	if _, err = mapEntries(dir, "../secret"); err == nil {
		t.Fatal("unsafe tile accepted")
	}
}

func TestMapRejectsCorruptTile(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	f, err := os.Create(filepath.Join(dir, "territories_calypsosystem_01.pak"))
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(f)
	data := []byte("damaged")
	w, err := z.CreateRaw(&zip.FileHeader{Name: mapPrefix + "x1/01_01.jpg", Method: 0, CRC32: 1, CompressedSize64: uint64(len(data)), UncompressedSize64: uint64(len(data))})
	if err != nil {
		t.Fatal(err)
	}
	w.Write(data)
	z.Close()
	f.Close()
	if _, err = mapEntries(dir, ""); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = mapEntries(dir, "x1/01_01.jpg")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("corrupted tile was accepted")
	}
}

func TestMapCatalogSeparatesMaps(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	paths := []string{"territories/arkadia/maps/planetarkadiasurface/", "territories/mindark/maps/space/"}
	f, err := os.Create(filepath.Join(dir, "territories_other_01.pak"))
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(f)
	for i, path := range paths {
		w, e := z.Create(path + "x1/01_01.jpg")
		if e != nil {
			t.Fatal(e)
		}
		_, _ = w.Write([]byte{byte('a' + i)})
	}
	_ = z.Close()
	_ = f.Close()
	// ============================================================================
	// ACT
	// ============================================================================
	catalog, err := mapCatalog(dir)
	if err != nil {
		t.Fatal(err)
	}
	_, err = mapEntriesFor(dir, paths[1], "")
	if err != nil {
		t.Fatal(err)
	}
	tile, err := mapEntriesFor(dir, paths[1], "x1/01_01.jpg")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if len(catalog) != 2 || err != nil || tile != base64.StdEncoding.EncodeToString([]byte("b")) {
		t.Fatalf("catalog=%v tile=%v err=%v", catalog, tile, err)
	}
}

func TestMapArchiveErrorsDistinguishMissingFolderAndArchives(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	// ============================================================================
	// ACT
	// ============================================================================
	_, missing := mapArchives(filepath.Join(dir, "missing"))
	_, empty := mapArchives(dir)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if missing == nil || missing.Error() != "Game data folder not found or unreadable" {
		t.Fatalf("missing folder: %v", missing)
	}
	if empty == nil || empty.Error() != "Game archives not found in the game data folder" {
		t.Fatalf("empty folder: %v", empty)
	}
}
