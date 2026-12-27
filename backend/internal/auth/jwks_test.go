package auth

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func signTestJWT(t *testing.T, priv *rsa.PrivateKey, header map[string]any, payload map[string]any) string {
	t.Helper()
	hBytes, err := json.Marshal(header)
	if err != nil {
		t.Fatalf("marshal header: %v", err)
	}
	pBytes, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	hEnc := base64.RawURLEncoding.EncodeToString(hBytes)
	pEnc := base64.RawURLEncoding.EncodeToString(pBytes)
	signingInput := hEnc + "." + pEnc
	digest := sha256.Sum256([]byte(signingInput))
	sig, err := rsa.SignPKCS1v15(rand.Reader, priv, crypto.SHA256, digest[:])
	if err != nil {
		t.Fatalf("sign jwt: %v", err)
	}
	return signingInput + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func makeJWK(kid string, pub *rsa.PublicKey) jwkKey {
	return jwkKey{
		Kty: "RSA",
		Kid: kid,
		Use: "sig",
		Alg: "RS256",
		N:   base64.RawURLEncoding.EncodeToString(pub.N.Bytes()),
		E:   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(pub.E)).Bytes()),
	}
}

func TestJWKSVerifier(t *testing.T) {
	priv1, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate key 1: %v", err)
	}
	priv2, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate key 2: %v", err)
	}

	var activeKeys atomic.Value
	activeKeys.Store([]jwkKey{makeJWK("kid-1", &priv1.PublicKey)})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/.well-known/jwks.json" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(jwksDocument{Keys: activeKeys.Load().([]jwkKey)})
	}))
	defer srv.Close()

	now := time.Unix(1700000000, 0)
	verifier := NewJWKSVerifier(srv.URL, "pinzoro-lab-api", srv.Client(), func() time.Time { return now })

	t.Run("accepts valid RS256 token", func(t *testing.T) {
		tok := signTestJWT(t, priv1,
			map[string]any{"alg": "RS256", "kid": "kid-1"},
			map[string]any{
				"iss":    srv.URL,
				"sub":    "user_abc",
				"aud":    "pinzoro-lab-api",
				"exp":    now.Add(60 * time.Second).Unix(),
				"nbf":    now.Add(-5 * time.Second).Unix(),
				"name":   "Keita",
				"avatar": "https://img.clerk.com/a.png",
			},
		)

		id, err := verifier.Verify(context.Background(), tok)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if id.Subject != "user_abc" || id.DisplayName != "Keita" || id.AvatarURL == nil || *id.AvatarURL != "https://img.clerk.com/a.png" {
			t.Fatalf("unexpected identity: %+v", id)
		}
	})

	t.Run("accepts array audience containing expected value", func(t *testing.T) {
		tok := signTestJWT(t, priv1,
			map[string]any{"alg": "RS256", "kid": "kid-1"},
			map[string]any{
				"iss": srv.URL,
				"sub": "user_arr",
				"aud": []string{"other", "pinzoro-lab-api"},
				"exp": now.Add(60 * time.Second).Unix(),
			},
		)

		id, err := verifier.Verify(context.Background(), tok)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if id.Subject != "user_arr" || id.DisplayName != defaultDisplayName {
			t.Fatalf("unexpected identity: %+v", id)
		}
	})

	t.Run("rejects expired token", func(t *testing.T) {
		tok := signTestJWT(t, priv1,
			map[string]any{"alg": "RS256", "kid": "kid-1"},
			map[string]any{
				"iss": srv.URL,
				"sub": "user_exp",
				"aud": "pinzoro-lab-api",
				"exp": now.Add(-10 * time.Second).Unix(),
			},
		)

		_, err := verifier.Verify(context.Background(), tok)
		if !errors.Is(err, ErrTokenExpired) {
			t.Fatalf("err = %v, want ErrTokenExpired", err)
		}
	})

	t.Run("rejects wrong audience issuer alg and signature", func(t *testing.T) {
		badCases := []string{
			signTestJWT(t, priv1,
				map[string]any{"alg": "RS256", "kid": "kid-1"},
				map[string]any{"iss": srv.URL, "sub": "u", "aud": "wrong-aud", "exp": now.Add(60 * time.Second).Unix()},
			),
			signTestJWT(t, priv1,
				map[string]any{"alg": "RS256", "kid": "kid-1"},
				map[string]any{"iss": "https://evil.example", "sub": "u", "aud": "pinzoro-lab-api", "exp": now.Add(60 * time.Second).Unix()},
			),
			signTestJWT(t, priv1,
				map[string]any{"alg": "HS256", "kid": "kid-1"},
				map[string]any{"iss": srv.URL, "sub": "u", "aud": "pinzoro-lab-api", "exp": now.Add(60 * time.Second).Unix()},
			),
			signTestJWT(t, priv2,
				map[string]any{"alg": "RS256", "kid": "kid-1"},
				map[string]any{"iss": srv.URL, "sub": "u", "aud": "pinzoro-lab-api", "exp": now.Add(60 * time.Second).Unix()},
			),
			"not-a-jwt",
		}

		for i, tok := range badCases {
			if _, err := verifier.Verify(context.Background(), tok); !errors.Is(err, ErrInvalidToken) {
				t.Fatalf("case %d: err = %v, want ErrInvalidToken", i, err)
			}
		}
	})

	t.Run("refreshes JWKS on key rotation", func(t *testing.T) {
		activeKeys.Store([]jwkKey{makeJWK("kid-2", &priv2.PublicKey)})
		now = now.Add(31 * time.Second)

		tok := signTestJWT(t, priv2,
			map[string]any{"alg": "RS256", "kid": "kid-2"},
			map[string]any{
				"iss": srv.URL,
				"sub": "user_rotated",
				"aud": "pinzoro-lab-api",
				"exp": now.Add(60 * time.Second).Unix(),
			},
		)

		id, err := verifier.Verify(context.Background(), tok)
		if err != nil {
			t.Fatalf("unexpected err after key rotation: %v", err)
		}
		if id.Subject != "user_rotated" {
			t.Fatalf("subject = %q, want user_rotated", id.Subject)
		}
	})
}
