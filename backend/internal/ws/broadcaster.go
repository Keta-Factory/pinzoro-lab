package ws

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi"
	"github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi/types"
)

var ErrPostToConnection = errors.New("post_to_connection_failed")

type APIGatewayBroadcaster struct {
	client *apigatewaymanagementapi.Client
}

func NewStaticAPIGatewayBroadcaster(cfg aws.Config, endpoint string) *APIGatewayBroadcaster {
	trimmed := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if strings.HasPrefix(trimmed, "wss://") {
		trimmed = "https://" + strings.TrimPrefix(trimmed, "wss://")
	}
	client := apigatewaymanagementapi.NewFromConfig(cfg, func(o *apigatewaymanagementapi.Options) {
		o.BaseEndpoint = aws.String(trimmed)
	})
	return &APIGatewayBroadcaster{client: client}
}

func NewAPIGatewayBroadcasterFactory(cfg aws.Config) BroadcasterFactory {
	return func(domainName, stage string) Broadcaster {
		endpoint := fmt.Sprintf("https://%s/%s", domainName, stage)
		return NewStaticAPIGatewayBroadcaster(cfg, endpoint)
	}
}

func (b *APIGatewayBroadcaster) PostToConnection(ctx context.Context, connectionID string, payload []byte) error {
	_, err := b.client.PostToConnection(ctx, &apigatewaymanagementapi.PostToConnectionInput{
		ConnectionId: aws.String(connectionID),
		Data:         payload,
	})
	if err != nil {
		var gone *types.GoneException
		if errors.As(err, &gone) {
			return ErrConnectionGone
		}
		return ErrPostToConnection
	}
	return nil
}
