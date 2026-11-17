package main

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"crypto/md5"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
)

const mapPrefix = "territories/calypsosystem/maps/02_calypso/"

var mapTileName = regexp.MustCompile(`^x(1|2|4|8|16|64|128)/[0-9]{2}_[0-9]{2}\.jpg$`)
var mapKey = []byte{0xb5, 0xa3, 0xba, 0xdb, 0xfd, 0x57, 0x9e, 0x35, 0xdf, 0x30, 0xed, 0xf1, 0xb6, 0x4a, 0xa3, 0xc7}

// Entropia's archive cipher uses XOR swaps, including when both indices coincide.
// Format reference: https://aluigi.altervista.org/bms/entropia.bms
func decryptMapEntry(data []byte, crc uint32) {
	var c [4]byte
	binary.LittleEndian.PutUint32(c[:], crc)
	h := md5.New()
	h.Write(mapKey)
	h.Write(c[:])
	key := h.Sum(nil)
	var s [256]byte
	for i := range s {
		s[i] = byte(i)
	}
	var j byte
	for i := 0; i < 256; i++ {
		j += s[i] + key[i%16]
		s[i] ^= s[j]
		s[j] ^= s[i]
		s[i] ^= s[j]
	}
	var x, y byte
	for i := 0; i < len(data)+768; i++ {
		x++
		y += s[x]
		s[x] ^= s[y]
		s[y] ^= s[x]
		s[x] ^= s[y]
		if i >= 768 {
			data[i-768] ^= s[byte(s[x]+s[y])]
		}
	}
}
func mapArchives(dir string) ([]string, error) {
	dirs := []string{dir, filepath.Join(dir, "public_users_data", "dynamic_content"), filepath.Join(dir, "dynamic_content")}
	if dir == "" {
		if runtime.GOOS == "windows" {
			dirs = []string{filepath.Join(os.Getenv("PROGRAMDATA"), "entropia universe", "public_users_data", "dynamic_content")}
		} else {
			dirs = nil
			volumes, _ := os.ReadDir("/Volumes")
			for _, v := range volumes {
				dirs = append(dirs, filepath.Join("/Volumes", v.Name(), "ProgramData", "entropia universe", "public_users_data", "dynamic_content"))
			}
		}
	}
	readable := false
	for _, d := range dirs {
		if d == "" {
			continue
		}
		var paths []string
		entries, err := os.ReadDir(d)
		if err != nil {
			continue
		}
		readable = true
		for _, e := range entries {
			if !e.IsDir() && strings.HasPrefix(e.Name(), "territories_") && strings.HasSuffix(e.Name(), ".pak") {
				paths = append(paths, filepath.Join(d, e.Name()))
			}
		}
		if len(paths) > 0 {
			sort.Strings(paths)
			return paths, nil
		}
	}
	if readable {
		return nil, fmt.Errorf("Game archives not found in the game data folder")
	}
	return nil, fmt.Errorf("Game data folder not found or unreadable")
}

var mapIndex = struct {
	sync.Mutex
	entries map[string]map[string]string
}{entries: make(map[string]map[string]string)}

func mapEntries(dir, wanted string) (interface{}, error) {
	return mapEntriesFor(dir, mapPrefix, wanted)
}

func mapEntriesFor(dir, prefix, wanted string) (interface{}, error) {
	if !strings.HasPrefix(prefix, "territories/") || !strings.Contains(prefix, "/maps/") || strings.Contains(prefix, "..") || !strings.HasSuffix(prefix, "/") {
		return nil, fmt.Errorf("invalid map")
	}
	archives, err := mapArchives(dir)
	if err != nil {
		return nil, err
	}
	if wanted != "" && !mapTileName.MatchString(wanted) {
		return nil, fmt.Errorf("invalid map tile")
	}
	names := map[string]string{}
	cacheKey := filepath.Dir(archives[0]) + "|" + prefix
	if wanted != "" {
		mapIndex.Lock()
		archive := mapIndex.entries[cacheKey][wanted]
		mapIndex.Unlock()
		if archive == "" {
			return nil, fmt.Errorf("map tile not found; reload map")
		}
		archives = []string{archive}
	}
	for _, p := range archives {
		z, e := zip.OpenReader(p)
		if e != nil {
			return nil, fmt.Errorf("cannot read game archive: %w", e)
		}
		for _, f := range z.File {
			name := strings.TrimPrefix(f.Name, prefix)
			if name == f.Name || !mapTileName.MatchString(name) {
				continue
			}
			if wanted == "" {
				names[name] = p
				continue
			}
			if name != wanted {
				continue
			}
			if f.UncompressedSize64 > 8<<20 || f.CompressedSize64 > 8<<20 {
				z.Close()
				return nil, fmt.Errorf("map tile is too large")
			}
			r, e := f.OpenRaw()
			if e != nil {
				z.Close()
				return nil, e
			}
			raw, e := io.ReadAll(r)
			if e != nil {
				z.Close()
				return nil, e
			}
			var data []byte
			switch f.Method {
			case 2:
				decryptMapEntry(raw, f.CRC32)
				fallthrough
			case 8:
				d := flate.NewReader(bytes.NewReader(raw))
				data, e = io.ReadAll(io.LimitReader(d, 8<<20+1))
				d.Close()
			case 0:
				data = raw
			default:
				e = fmt.Errorf("unsupported map archive format")
			}
			z.Close()
			if e != nil {
				return nil, e
			}
			if uint64(len(data)) != f.UncompressedSize64 || crc32.ChecksumIEEE(data) != f.CRC32 {
				return nil, fmt.Errorf("map tile failed integrity check")
			}
			return base64.StdEncoding.EncodeToString(data), nil
		}
		z.Close()
	}
	if wanted != "" {
		return nil, fmt.Errorf("map tile not found")
	}
	list := make([]string, 0, len(names))
	for n := range names {
		list = append(list, n)
	}
	sort.Strings(list)
	mapIndex.Lock()
	mapIndex.entries[cacheKey] = names
	mapIndex.Unlock()
	if len(list) == 0 {
		return nil, fmt.Errorf("Map tiles not found in game archives")
	}
	return list, nil
}

// mapCatalog discovers map roots without reading or extracting tile data.
func mapCatalog(dir string) ([]string, error) {
	archives, err := mapArchives(dir)
	if err != nil {
		return nil, err
	}
	found := map[string]bool{}
	for _, p := range archives {
		z, e := zip.OpenReader(p)
		if e != nil {
			return nil, fmt.Errorf("cannot read game archive: %w", e)
		}
		for _, f := range z.File {
			i := strings.LastIndex(f.Name, "/x")
			if i < 0 || !mapTileName.MatchString(f.Name[i+1:]) {
				continue
			}
			prefix := f.Name[:i+1]
			if strings.HasPrefix(prefix, "territories/") && strings.Contains(prefix, "/maps/") && !strings.Contains(prefix, "..") {
				found[prefix] = true
			}
		}
		z.Close()
	}
	result := make([]string, 0, len(found))
	for p := range found {
		result = append(result, p)
	}
	sort.Strings(result)
	return result, nil
}
