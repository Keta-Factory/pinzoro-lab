package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/db"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/health"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/user"
	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
)

const defaultSSMParamName = "/pinzoro-lab/dev/database-url"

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

	lambda.Start(func(ctx context.Context, req events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
		if req.RequestContext.HTTP.Method == http.MethodGet && req.RawPath == "/health/db" {
			res := healthHandler.HandleDBHealth(ctx)
			return events.APIGatewayV2HTTPResponse{
				StatusCode: res.StatusCode,
				Headers:    res.Headers,
				Body:       res.Body,
			}, nil
		}

		if req.RequestContext.HTTP.Method == http.MethodGet && req.RawPath == "/me" {
			identity, err := auth.ExtractIdentity(req)
			if err != nil {
				return events.APIGatewayV2HTTPResponse{
					StatusCode: http.StatusUnauthorized,
					Headers: map[string]string{
						"content-type": "application/json",
					},
					Body: `{"error":"unauthorized"}`,
				}, nil
			}
			res := userHandler.HandleMe(ctx, identity)
			return events.APIGatewayV2HTTPResponse{
				StatusCode: res.StatusCode,
				Headers:    res.Headers,
				Body:       res.Body,
			}, nil
		}

		return events.APIGatewayV2HTTPResponse{
			StatusCode: http.StatusNotFound,
			Headers: map[string]string{
				"content-type": "application/json",
			},
			Body: `{"error":"not_found"}`,
		}, nil
	})
}
