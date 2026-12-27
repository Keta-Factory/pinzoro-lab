package main

import (
	"context"
	"log/slog"
	"os"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/ws"
	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

const (
	defaultTableName     = "pinzoro-lab-dev-ws-connections"
	defaultIndexName     = "connectionId-index"
	defaultClerkAudience = "pinzoro-lab-api"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	cfg, err := awsconfig.LoadDefaultConfig(context.Background())
	if err != nil {
		logger.Error("aws_config_load_failed")
		os.Exit(1)
	}

	tableName := os.Getenv("WS_CONNECTIONS_TABLE")
	if tableName == "" {
		tableName = defaultTableName
	}
	indexName := os.Getenv("WS_CONNECTIONS_GSI")
	if indexName == "" {
		indexName = defaultIndexName
	}
	clerkIssuer := os.Getenv("CLERK_ISSUER")
	if clerkIssuer == "" {
		logger.Error("clerk_issuer_missing")
		os.Exit(1)
	}
	clerkAudience := os.Getenv("CLERK_AUDIENCE")
	if clerkAudience == "" {
		clerkAudience = defaultClerkAudience
	}

	store := ws.NewDynamoStore(dynamodb.NewFromConfig(cfg), tableName, indexName)
	broadcasterFactory := ws.NewAPIGatewayBroadcasterFactory(cfg)
	verifier := auth.NewJWKSVerifier(clerkIssuer, clerkAudience, nil, nil)
	handler := ws.NewHandler(store, broadcasterFactory, verifier, nil, func(route string, err error) {
		logger.Error("ws_handler_failed", "route", route, "reason", err.Error())
	})

	lambda.Start(func(ctx context.Context, req events.APIGatewayWebsocketProxyRequest) (events.APIGatewayProxyResponse, error) {
		return handler.Handle(ctx, req), nil
	})
}
