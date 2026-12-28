package room

import (
	"bytes"
	"encoding/json"
	"math"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	chinchiroRateSumEpsilon = 1e-9
	minCustomInviteCodeLen  = 3
	maxCustomInviteCodeLen  = 12
	maxInviteCodeInputLen   = 32
	maxSpectatorIDs         = 50
	maxLineupChildIDs       = 20
	maxRoundChipDeltas      = 50
	maxEntityIDLen          = 128
)

func normalizeCustomInviteCode(raw string) (string, error) {
	code := strings.ToUpper(strings.TrimSpace(raw))
	if code == "" {
		return "", nil
	}
	if len(code) < minCustomInviteCodeLen || len(code) > maxCustomInviteCodeLen {
		return "", ErrInvalidCustomInviteCode
	}
	for i := 0; i < len(code); i++ {
		c := code[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) {
			return "", ErrInvalidCustomInviteCode
		}
	}
	return code, nil
}

func normalizeUpdatePatch(in UpdateRoomInput) (UpdateRoomInput, error) {
	if in.GameType != nil && in.ActiveRoundLineup != nil {
		return UpdateRoomInput{}, ErrInvalidLineup
	}

	var out UpdateRoomInput

	if in.Status != nil {
		if *in.Status != StatusPlaying && *in.Status != StatusFinished {
			return UpdateRoomInput{}, ErrInvalidStatus
		}
		st := *in.Status
		out.Status = &st
	}

	if in.ActiveRoundLineupSet {
		out.ActiveRoundLineupSet = true
		if in.ActiveRoundLineup != nil {
			validated, err := validateActiveRoundLineup(*in.ActiveRoundLineup)
			if err != nil {
				return UpdateRoomInput{}, err
			}
			out.ActiveRoundLineup = &validated
		}
	}

	if in.ShortageSpectatorIDs != nil {
		ids, err := validateSpectatorIDs(*in.ShortageSpectatorIDs)
		if err != nil {
			return UpdateRoomInput{}, err
		}
		out.ShortageSpectatorIDs = &ids
	}

	if in.GameType != nil {
		if !isValidGameType(*in.GameType) {
			return UpdateRoomInput{}, ErrInvalidGameType
		}
		gt := *in.GameType
		out.GameType = &gt
	}

	if in.ChinchiroRates != nil {
		validated, err := validateChinchiroRates(*in.ChinchiroRates)
		if err != nil {
			return UpdateRoomInput{}, err
		}
		out.ChinchiroRates = &validated
	}

	return out, nil
}

func mergeSettingsJSON(currentRaw json.RawMessage, patch UpdateRoomInput) (json.RawMessage, error) {
	obj := make(map[string]json.RawMessage)
	trimmed := bytes.TrimSpace(currentRaw)
	if len(trimmed) > 0 && trimmed[0] == '{' {
		_ = json.Unmarshal(trimmed, &obj)
	}

	if patch.ActiveRoundLineupSet {
		if patch.ActiveRoundLineup == nil {
			obj["activeRoundLineup"] = json.RawMessage("null")
		} else {
			b, err := json.Marshal(patch.ActiveRoundLineup)
			if err != nil {
				return nil, ErrRoomUpdate
			}
			obj["activeRoundLineup"] = b
		}
	}

	if patch.ShortageSpectatorIDs != nil {
		ids := *patch.ShortageSpectatorIDs
		if ids == nil {
			ids = make([]string, 0)
		}
		b, err := json.Marshal(ids)
		if err != nil {
			return nil, ErrRoomUpdate
		}
		obj["shortageSpectatorIds"] = b
	}

	if patch.ChinchiroRates != nil {
		b, err := json.Marshal(patch.ChinchiroRates)
		if err != nil {
			return nil, ErrRoomUpdate
		}
		obj["chinchiroRates"] = b
	}

	if patch.GameType != nil {
		b, err := json.Marshal(*patch.GameType)
		if err != nil {
			return nil, ErrRoomUpdate
		}
		obj["gameType"] = b
		obj["activeRoundLineup"] = json.RawMessage("null")
	}

	merged, err := json.Marshal(obj)
	if err != nil {
		return nil, ErrRoomUpdate
	}
	return merged, nil
}

func extractInitialChips(settingsRaw []byte) int {
	trimmed := bytes.TrimSpace(settingsRaw)
	if len(trimmed) == 0 {
		return DefaultInitialChips
	}
	var parsed struct {
		InitialChips *int `json:"initialChips"`
	}
	if err := json.Unmarshal(trimmed, &parsed); err != nil || parsed.InitialChips == nil {
		return DefaultInitialChips
	}
	if *parsed.InitialChips <= 0 || *parsed.InitialChips > math.MaxInt32 {
		return DefaultInitialChips
	}
	return *parsed.InitialChips
}

func validateChinchiroRates(setting ChinchiroHandRateSetting) (ChinchiroHandRateSetting, error) {
	switch setting.Mode {
	case "default":
		return ChinchiroHandRateSetting{Mode: "default"}, nil
	case "custom":
		if setting.Rates == nil {
			return ChinchiroHandRateSetting{}, ErrInvalidChinchiroRates
		}
		r := *setting.Rates
		values := []float64{r.Arashi, r.Pinzoro, r.Hifumi, r.Shigoro}
		sum := 0.0
		for _, v := range values {
			if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 100 {
				return ChinchiroHandRateSetting{}, ErrInvalidChinchiroRates
			}
			sum += v
		}
		if sum > 100+chinchiroRateSumEpsilon {
			return ChinchiroHandRateSetting{}, ErrInvalidChinchiroRates
		}
		return ChinchiroHandRateSetting{
			Mode:  "custom",
			Rates: &r,
		}, nil
	default:
		return ChinchiroHandRateSetting{}, ErrInvalidChinchiroRates
	}
}

func validateActiveRoundLineup(in ActiveRoundLineup) (ActiveRoundLineup, error) {
	if in.RoundNo < 1 || in.RoundNo > math.MaxInt32 ||
		in.CycleNo < 1 || in.CycleNo > math.MaxInt32 ||
		!isValidGameType(in.GameType) ||
		in.BaseBet <= 0 || in.BaseBet > math.MaxInt32 {
		return ActiveRoundLineup{}, ErrInvalidLineup
	}

	parentID, ok := normalizeEntityID(in.ParentID)
	if !ok {
		return ActiveRoundLineup{}, ErrInvalidLineup
	}

	if len(in.ChildIDs) == 0 || len(in.ChildIDs) > maxLineupChildIDs {
		return ActiveRoundLineup{}, ErrInvalidLineup
	}
	childIDs := make([]string, len(in.ChildIDs))
	seen := make(map[string]struct{}, len(in.ChildIDs)+1)
	seen[parentID] = struct{}{}
	for i, raw := range in.ChildIDs {
		id, ok := normalizeEntityID(raw)
		if !ok {
			return ActiveRoundLineup{}, ErrInvalidLineup
		}
		if _, dup := seen[id]; dup {
			return ActiveRoundLineup{}, ErrInvalidLineup
		}
		seen[id] = struct{}{}
		childIDs[i] = id
	}

	var dealVersion *int
	if in.DealVersion != nil {
		if *in.DealVersion < 1 || *in.DealVersion > math.MaxInt32 {
			return ActiveRoundLineup{}, ErrInvalidLineup
		}
		v := *in.DealVersion
		dealVersion = &v
	}

	var rates *ChinchiroHandRateSetting
	if in.ChinchiroRates != nil {
		validated, err := validateChinchiroRates(*in.ChinchiroRates)
		if err != nil {
			return ActiveRoundLineup{}, ErrInvalidLineup
		}
		rates = &validated
	}

	return ActiveRoundLineup{
		RoundNo:        in.RoundNo,
		CycleNo:        in.CycleNo,
		GameType:       in.GameType,
		ParentID:       parentID,
		ChildIDs:       childIDs,
		BaseBet:        in.BaseBet,
		DealVersion:    dealVersion,
		ChinchiroRates: rates,
	}, nil
}

func validateSpectatorIDs(in []string) ([]string, error) {
	if len(in) > maxSpectatorIDs {
		return nil, ErrInvalidSpectators
	}
	out := make([]string, len(in))
	seen := make(map[string]struct{}, len(in))
	for i, raw := range in {
		id, ok := normalizeEntityID(raw)
		if !ok {
			return nil, ErrInvalidSpectators
		}
		if _, dup := seen[id]; dup {
			return nil, ErrInvalidSpectators
		}
		seen[id] = struct{}{}
		out[i] = id
	}
	return out, nil
}

func normalizeEntityID(raw string) (string, bool) {
	id := strings.TrimSpace(raw)
	if id == "" || len(id) > maxEntityIDLen || !utf8.ValidString(id) || containsControlRune(id) {
		return "", false
	}
	return id, true
}

func isRoomMember(userID, hostUserID string, participants []Participant) bool {
	if userID == hostUserID {
		return true
	}
	for _, p := range participants {
		if p.UserID != nil && *p.UserID == userID {
			return true
		}
	}
	return false
}

func isValidGameType(gt string) bool {
	return gt == GameTypeChinchiro || gt == GameTypeBlackjack
}

func isValidPresentationFrequency(freq string) bool {
	return freq == "high" || freq == "normal" || freq == "none"
}

func containsControlRune(s string) bool {
	for _, r := range s {
		if unicode.IsControl(r) {
			return true
		}
	}
	return false
}

func isValidUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
			continue
		}
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}

func validateSettleRoundInput(in SettleRoundInput) (SettleRoundInput, error) {
	if !isValidGameType(in.GameType) {
		return SettleRoundInput{}, ErrInvalidGameType
	}
	if in.CycleNo < 1 || in.CycleNo > math.MaxInt32 || in.RoundNo < 1 || in.RoundNo > math.MaxInt32 {
		return SettleRoundInput{}, ErrInvalidRoundInput
	}
	if !isValidUUID(in.ParentParticipantID) {
		return SettleRoundInput{}, ErrInvalidParticipantID
	}
	if in.ChipDeltas == nil || len(in.ChipDeltas) > maxRoundChipDeltas {
		return SettleRoundInput{}, ErrInvalidRoundInput
	}

	normalized := make(map[string]int, len(in.ChipDeltas))
	for rawID, delta := range in.ChipDeltas {
		if !isValidUUID(rawID) {
			return SettleRoundInput{}, ErrInvalidParticipantID
		}
		id := strings.ToLower(rawID)
		if _, dup := normalized[id]; dup {
			return SettleRoundInput{}, ErrInvalidRoundInput
		}
		normalized[id] = delta
	}

	var sum int64
	for _, delta := range normalized {
		if delta < math.MinInt32 || delta > math.MaxInt32 {
			return SettleRoundInput{}, ErrInvalidRoundInput
		}
		sum += int64(delta)
	}
	if sum != 0 {
		return SettleRoundInput{}, ErrInvalidChipDeltas
	}

	return SettleRoundInput{
		GameType:            in.GameType,
		CycleNo:             in.CycleNo,
		RoundNo:             in.RoundNo,
		ParentParticipantID: strings.ToLower(in.ParentParticipantID),
		ChipDeltas:          normalized,
	}, nil
}

func collectRoundParticipantIDs(in SettleRoundInput) []string {
	seen := make(map[string]struct{}, len(in.ChipDeltas)+1)
	seen[in.ParentParticipantID] = struct{}{}
	for id := range in.ChipDeltas {
		seen[id] = struct{}{}
	}
	ids := make([]string, 0, len(seen))
	for id := range seen {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

func clearPendingSettlement(settingsRaw []byte) (json.RawMessage, bool, error) {
	trimmed := bytes.TrimSpace(settingsRaw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, false, nil
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &obj); err != nil {
		return nil, false, nil
	}
	raw, exists := obj["pendingSettlement"]
	if !exists || isJSONNull(raw) {
		return nil, false, nil
	}
	obj["pendingSettlement"] = json.RawMessage("null")
	updated, err := json.Marshal(obj)
	if err != nil {
		return nil, false, err
	}
	return updated, true, nil
}
