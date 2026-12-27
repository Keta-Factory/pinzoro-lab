package auth

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	clockSkewSeconds      = 5
	jwksCacheTTL          = 15 * time.Minute
	jwksRefreshMinBackoff = 30 * time.Second
)

var (
	ErrInvalidToken = errors.New("invalid_token")
	ErrTokenExpired = errors.New("token_expired")
	ErrJWKSFetch    = errors.New("jwks_fetch_failed")
)

type TokenVerifier interface {
	Verify(ctx context.Context, rawToken string) (Identity, error)
}

type JWKSVerifier struct {
	issuer     string
	audience   string
	jwksURL    string
	httpClient *http.Client
	now        func() time.Time

	mu          sync.RWMutex
	keys        map[string]*rsa.PublicKey
	fetchedAt   time.Time
	lastRefresh time.Time
}

type jwtHeader struct {
	Alg string `json:"alg"`
	Kid string `json:"kid"`
}

type jwtClaims struct {
	Iss    string          `json:"iss"`
	Sub    string          `json:"sub"`
	Aud    json.RawMessage `json:"aud"`
	Exp    int64           `json:"exp"`
	Nbf    int64           `json:"nbf"`
	Name   string          `json:"name"`
	Avatar string          `json:"avatar"`
}

type jwksDocument struct {
	Keys []jwkKey `json:"keys"`
}

type jwkKey struct {
	Kty string `json:"kty"`
	Kid string `json:"kid"`
	Use string `json:"use"`
	Alg string `json:"alg"`
	N   string `json:"n"`
	E   string `json:"e"`
}

func NewJWKSVerifier(issuer, audience string, httpClient *http.Client, now func() time.Time) *JWKSVerifier {
	trimmedIssuer := strings.TrimRight(strings.TrimSpace(issuer), "/")
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 5 * time.Second}
	}
	if now == nil {
		now = time.Now
	}
	return &JWKSVerifier{
		issuer:     trimmedIssuer,
		audience:   strings.TrimSpace(audience),
		jwksURL:    trimmedIssuer + "/.well-known/jwks.json",
		httpClient: httpClient,
		now:        now,
		keys:       map[string]*rsa.PublicKey{},
	}
}

func (v *JWKSVerifier) Verify(ctx context.Context, rawToken string) (Identity, error) {
	if v.issuer == "" || v.audience == "" {
		return Identity{}, ErrInvalidToken
	}

	token := strings.TrimSpace(rawToken)
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Identity{}, ErrInvalidToken
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return Identity{}, ErrInvalidToken
	}
	var hdr jwtHeader
	if err := json.Unmarshal(headerBytes, &hdr); err != nil {
		return Identity{}, ErrInvalidToken
	}
	if hdr.Alg != "RS256" || strings.TrimSpace(hdr.Kid) == "" {
		return Identity{}, ErrInvalidToken
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return Identity{}, ErrInvalidToken
	}
	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return Identity{}, ErrInvalidToken
	}

	pubKey, err := v.getPublicKey(ctx, hdr.Kid)
	if err != nil {
		return Identity{}, err
	}

	signingInput := parts[0] + "." + parts[1]
	digest := sha256.Sum256([]byte(signingInput))
	if err := rsa.VerifyPKCS1v15(pubKey, crypto.SHA256, digest[:], sigBytes); err != nil {
		return Identity{}, ErrInvalidToken
	}

	var claims jwtClaims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return Identity{}, ErrInvalidToken
	}

	if strings.TrimRight(strings.TrimSpace(claims.Iss), "/") != v.issuer {
		return Identity{}, ErrInvalidToken
	}
	if !matchAudience(claims.Aud, v.audience) {
		return Identity{}, ErrInvalidToken
	}

	nowUnix := v.now().Unix()
	if claims.Exp == 0 || nowUnix >= claims.Exp+clockSkewSeconds {
		return Identity{}, ErrTokenExpired
	}
	if claims.Nbf != 0 && nowUnix+clockSkewSeconds < claims.Nbf {
		return Identity{}, ErrInvalidToken
	}

	sub := strings.TrimSpace(claims.Sub)
	if sub == "" {
		return Identity{}, ErrInvalidToken
	}

	displayName := strings.TrimSpace(claims.Name)
	if displayName == "" {
		displayName = defaultDisplayName
	}

	var avatarURL *string
	if rawAvatar := strings.TrimSpace(claims.Avatar); rawAvatar != "" {
		avatarURL = &rawAvatar
	}

	return Identity{
		Provider:    ProviderClerk,
		Subject:     sub,
		DisplayName: displayName,
		AvatarURL:   avatarURL,
	}, nil
}

func (v *JWKSVerifier) getPublicKey(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	now := v.now()

	v.mu.RLock()
	key, ok := v.keys[kid]
	fresh := !v.fetchedAt.IsZero() && now.Sub(v.fetchedAt) < jwksCacheTTL
	v.mu.RUnlock()

	if ok && fresh {
		return key, nil
	}

	if err := v.refreshKeys(ctx, !ok); err != nil {
		if ok {
			return key, nil
		}
		return nil, err
	}

	v.mu.RLock()
	key, ok = v.keys[kid]
	v.mu.RUnlock()
	if !ok {
		return nil, ErrInvalidToken
	}
	return key, nil
}

func (v *JWKSVerifier) refreshKeys(ctx context.Context, forceOnMissing bool) error {
	v.mu.Lock()
	defer v.mu.Unlock()

	now := v.now()
	if !v.lastRefresh.IsZero() && now.Sub(v.lastRefresh) < jwksRefreshMinBackoff {
		if forceOnMissing {
			return ErrInvalidToken
		}
		return nil
	}
	v.lastRefresh = now

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return ErrJWKSFetch
	}
	resp, err := v.httpClient.Do(req)
	if err != nil {
		return ErrJWKSFetch
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return ErrJWKSFetch
	}

	var doc jwksDocument
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil {
		return ErrJWKSFetch
	}

	parsed := make(map[string]*rsa.PublicKey, len(doc.Keys))
	for _, k := range doc.Keys {
		if k.Kty != "RSA" || k.Kid == "" || k.N == "" || k.E == "" {
			continue
		}
		pub, err := parseRSAPublicKey(k.N, k.E)
		if err != nil {
			continue
		}
		parsed[k.Kid] = pub
	}
	if len(parsed) == 0 {
		return ErrJWKSFetch
	}

	v.keys = parsed
	v.fetchedAt = now
	return nil
}

func parseRSAPublicKey(nB64, eB64 string) (*rsa.PublicKey, error) {
	nBytes, err := base64.RawURLEncoding.DecodeString(nB64)
	if err != nil {
		return nil, err
	}
	eBytes, err := base64.RawURLEncoding.DecodeString(eB64)
	if err != nil {
		return nil, err
	}
	e := new(big.Int).SetBytes(eBytes)
	if !e.IsInt64() || e.Int64() <= 0 {
		return nil, ErrInvalidToken
	}
	return &rsa.PublicKey{
		N: new(big.Int).SetBytes(nBytes),
		E: int(e.Int64()),
	}, nil
}

func matchAudience(raw json.RawMessage, expected string) bool {
	if len(raw) == 0 {
		return false
	}
	var single string
	if err := json.Unmarshal(raw, &single); err == nil {
		return single == expected
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err == nil {
		for _, item := range list {
			if item == expected {
				return true
			}
		}
	}
	return false
}
