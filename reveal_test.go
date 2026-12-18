package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestHandleReveal(t *testing.T) {
	dir := t.TempDir()
	filePath := filepath.Join(dir, "sample.md")
	if err := os.WriteFile(filePath, []byte("# hello\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	var gotPath string
	var gotIsDir bool
	s := &webServer{
		startDir: dir,
		revealFn: func(absPath string, isDir bool) error {
			gotPath = absPath
			gotIsDir = isDir
			return nil
		},
	}
	h := s.handler()

	t.Run("GET is rejected with 405", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8421/api/reveal", nil)
		req.Host = "127.0.0.1:8421"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("got %d, want %d", rec.Code, http.StatusMethodNotAllowed)
		}
	})

	t.Run("cross-site POST is blocked by CSRF guard", func(t *testing.T) {
		body, _ := json.Marshal(map[string]string{"path": filePath})
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8421/api/reveal", bytes.NewReader(body))
		req.Host = "127.0.0.1:8421"
		req.Header.Set("Sec-Fetch-Site", "cross-site")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("got %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("missing file returns 404", func(t *testing.T) {
		body, _ := json.Marshal(map[string]string{"path": filepath.Join(dir, "nope.md")})
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8421/api/reveal", bytes.NewReader(body))
		req.Host = "127.0.0.1:8421"
		req.Header.Set("Sec-Fetch-Site", "same-origin")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("got %d, want %d", rec.Code, http.StatusNotFound)
		}
	})

	t.Run("valid file calls revealFn with abs path", func(t *testing.T) {
		gotPath = ""
		gotIsDir = true
		body, _ := json.Marshal(map[string]string{"path": filePath})
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8421/api/reveal", bytes.NewReader(body))
		req.Host = "127.0.0.1:8421"
		req.Header.Set("Sec-Fetch-Site", "same-origin")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("got %d (%s), want %d", rec.Code, rec.Body.String(), http.StatusOK)
		}
		if gotPath != filePath || gotIsDir {
			t.Fatalf("revealFn got (%q, %v), want (%q, false)", gotPath, gotIsDir, filePath)
		}
	})
}
