package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"strings"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/db"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/friend"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/health"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/room"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/session"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/user"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/ws"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
)

const (
	defaultSSMParamName     = "/pinzoro-lab/dev/database-url"
	defaultWSConnectionsGSI = "connectionId-index"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	cfg, err := awsconfig.LoadDefaultConfig(context.Background())
	if err != nil {
		logger.Error("aws_config_load_failed")
		os.Exit(1)
	}

	paramName := os.Getenv("DATABASE_URL_SSM_PARAM")
	if paramName == "" {
		paramName = defaultSSMParamName
	}

	connector := db.NewConnector(ssm.NewFromConfig(cfg), paramName)
	healthHandler := health.NewHandler(connector, func(err error) {
		logger.Error("db_health_check_failed", "reason", err.Error())
	})
	userHandler := user.NewHandler(user.NewRepository(connector), func(err error) {
		logger.Error("user_me_failed", "reason", err.Error())
	})
	friendHandler := friend.NewHandler(friend.NewService(friend.NewRepository(connector)), func(err error) {
		logger.Error("friend_api_failed", "reason", err.Error())
	})
	sessionHandler := session.NewHandler(session.NewService(session.NewRepository(connector)), func(err error) {
		logger.Error("session_api_failed", "reason", err.Error())
	})
	roomNotifier := newRoomNotifier(cfg, os.Getenv, logger)
	roomHandler := room.NewHandler(room.NewService(room.NewRepository(connector), roomNotifier), func(err error) {
		logger.Error("room_api_failed", "reason", err.Error())
	})

	mux := newRouter(healthHandler, userHandler, friendHandler, sessionHandler, roomHandler)
	lambda.Start(httpx.NewLambdaHandler(mux, logger))
}

func newRoomNotifier(cfg aws.Config, getenv func(string) string, logger *slog.Logger) room.RoomNotifier {
	wsEndpoint := strings.TrimSpace(getenv("WS_MANAGEMENT_ENDPOINT"))
	wsTable := strings.TrimSpace(getenv("WS_CONNECTIONS_TABLE"))
	if wsEndpoint == "" || wsTable == "" {
		return nil
	}
	wsIndex := strings.TrimSpace(getenv("WS_CONNECTIONS_GSI"))
	if wsIndex == "" {
		wsIndex = defaultWSConnectionsGSI
	}
	store := ws.NewDynamoStore(dynamodb.NewFromConfig(cfg), wsTable, wsIndex)
	broadcaster := ws.NewStaticAPIGatewayBroadcaster(cfg, wsEndpoint)
	return ws.NewRoomNotifier(store, broadcaster, func(err error) {
		if logger != nil {
			logger.Warn("ws_notify_failed", "reason", err.Error())
		}
	})
}

func newRouter(
	healthHandler *health.Handler,
	userHandler *user.Handler,
	friendHandler *friend.Handler,
	sessionHandler *session.Handler,
	roomHandler *room.Handler,
) *http.ServeMux {
	mux := httpx.NewMux()
	mux.HandleFunc("GET /health/db", func(w http.ResponseWriter, r *http.Request) {
		res := healthHandler.HandleDBHealth(r.Context())
		for k, v := range res.Headers {
			w.Header().Set(k, v)
		}
		w.WriteHeader(res.StatusCode)
		_, _ = w.Write([]byte(res.Body))
	})
	mux.Handle("GET /me", httpx.RequireAuth(http.HandlerFunc(userHandler.HandleMe)))
	mux.Handle("PATCH /me", httpx.RequireAuth(http.HandlerFunc(userHandler.HandleUpdateMe)))
	mux.Handle("GET /friends", httpx.RequireAuth(http.HandlerFunc(friendHandler.HandleListFriends)))
	mux.Handle("GET /friends/lookup", httpx.RequireAuth(http.HandlerFunc(friendHandler.HandleLookup)))
	mux.Handle("POST /friends/requests", httpx.RequireAuth(http.HandlerFunc(friendHandler.HandleSendRequest)))
	mux.Handle("POST /friends/{friendshipId}/accept", httpx.RequireAuth(http.HandlerFunc(friendHandler.HandleAccept)))
	mux.Handle("DELETE /friends/{friendshipId}", httpx.RequireAuth(http.HandlerFunc(friendHandler.HandleDelete)))
	mux.Handle("POST /sessions/local", httpx.RequireAuth(http.HandlerFunc(sessionHandler.HandleSaveLocal)))
	mux.Handle("GET /sessions/history", httpx.RequireAuth(http.HandlerFunc(sessionHandler.HandleListHistory)))
	mux.Handle("POST /rooms", httpx.RequireAuth(http.HandlerFunc(roomHandler.HandleCreate)))
	mux.Handle("POST /rooms/join", httpx.RequireAuth(http.HandlerFunc(roomHandler.HandleJoin)))
	mux.Handle("GET /rooms/{sessionId}", httpx.RequireAuth(http.HandlerFunc(roomHandler.HandleGetSnapshot)))
	mux.Handle("PATCH /rooms/{sessionId}", httpx.RequireAuth(http.HandlerFunc(roomHandler.HandleUpdate)))
	mux.Handle("POST /rooms/{sessionId}/participants/{participantId}/chips", httpx.RequireAuth(http.HandlerFunc(roomHandler.HandleAddChips)))
	mux.Handle("POST /rooms/{sessionId}/rounds", httpx.RequireAuth(http.HandlerFunc(roomHandler.HandleSettleRound)))
	return mux
}
